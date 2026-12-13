import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember, asAnon, asService, asUser, createBatch, createSlot, createTenant, createUser, placeOrder, pool,
} from "./helpers";

// Security sweep (Phase 6): checks that hold for every table and function,
// so a table or RPC added later without protection fails here.

afterAll(() => pool.end());

const OWN = `not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`;

describe("database hardening", () => {
  it("every public table has row level security on", async () => {
    const { rows } = await pool.query(`
      select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it("anonymous callers can't read any public table", async () => {
    const { rows } = await pool.query(`
      select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT')
          or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE'))`);
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it("every table signed-in users can read has a policy deciding which rows", async () => {
    const { rows } = await pool.query(`
      select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and has_table_privilege('authenticated', c.oid, 'SELECT')
        and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polcmd in ('r', '*'))`);
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it("every security definer function pins its search_path", async () => {
    const { rows } = await pool.query(`
      select n.nspname || '.' || p.proname as fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private') and p.prosecdef and ${OWN}
        and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) x where x like 'search_path=%')`);
    expect(rows.map((r) => r.fn)).toEqual([]);
  });

  it("no app function is callable anonymously, and signed-in users can call only my_permissions", async () => {
    const { rows } = await pool.query(`
      select p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') as anon
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and ${OWN}
        and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))`);
    expect(rows).toEqual([{ proname: "my_permissions", anon: false }]);
  });
});

describe("cross-tenant sweep", () => {
  let tenantA: string, ownerB: string, staffB: string;
  let tables: string[];

  beforeAll(async () => {
    // Tenant A with real activity in as many tables as possible.
    tenantA = await createTenant();
    const { productId } = await createBatch(tenantA, 10);
    const slotId = await createSlot(tenantA, 10);
    const order = await placeOrder({ tenantId: tenantA, items: [{ product_id: productId, quantity: 1 }], slotId });
    await asService((c) => c.query("select * from public.submit_payment($1, $2, '123456789012', null)", [tenantA, order.id]));
    await pool.query("insert into public.whatsapp_sessions (tenant_id, phone, state) values ($1, '+919800000009', '{}')", [tenantA]);
    await pool.query("insert into public.daily_summaries (tenant_id, summary_date, data) values ($1, current_date, '{}')", [tenantA]);

    const tenantB = await createTenant();
    ownerB = await createUser();
    staffB = await createUser();
    await addMember(tenantB, ownerB, "owner");
    await addMember(tenantB, staffB, "staff");

    const { rows } = await pool.query(`
      select table_name from information_schema.columns
      where table_schema = 'public' and column_name = 'tenant_id' order by table_name`);
    tables = rows.map((r) => r.table_name);
  });

  it("Tenant B's owner and staff see none of Tenant A's rows in any tenant table", async () => {
    expect(tables.length).toBeGreaterThan(15);
    for (const user of [ownerB, staffB]) {
      for (const table of tables) {
        const seen = await asUser(user, async (c) => {
          try {
            return (await c.query(`select count(*)::int as n from public.${table} where tenant_id = $1`, [tenantA])).rows[0].n;
          } catch (e) {
            if (/permission denied/.test(String(e))) return 0; // no grant at all is also isolation
            throw e;
          }
        });
        expect(seen, `${table} leaked to ${user === ownerB ? "owner" : "staff"} of another tenant`).toBe(0);
      }
    }
  });

  it("Tenant B's owner can't change or delete Tenant A's rows in any tenant table", async () => {
    for (const table of tables) {
      for (const sql of [
        `update public.${table} set tenant_id = tenant_id where tenant_id = $1`,
        `delete from public.${table} where tenant_id = $1`,
      ]) {
        const n = await asUser(ownerB, async (c) => {
          try {
            return (await c.query(sql, [tenantA])).rowCount;
          } catch (e) {
            if (/permission denied/.test(String(e))) return 0;
            throw e;
          }
        });
        expect(n, `${sql} (${table})`).toBe(0);
      }
    }
  });

  it("anonymous callers are refused on every tenant table", async () => {
    for (const table of tables) {
      await expect(asAnon((c) => c.query(`select 1 from public.${table} limit 1`)), table).rejects.toThrow(/permission denied/);
    }
  });
});

describe("platform tables", () => {
  it("only platform admins see platform settings and other businesses' subscriptions", async () => {
    const a = await createTenant();
    const b = await createTenant();
    const ownerA = await createUser();
    const staffA = await createUser();
    const admin = await createUser();
    await addMember(a, ownerA, "owner");
    await addMember(a, staffA, "staff");
    await pool.query("insert into public.platform_admins (user_id) values ($1)", [admin]);

    const subs = (u: string) => asUser(u, async (c) => (await c.query("select tenant_id from public.subscriptions where tenant_id = any($1)", [[a, b]])).rows.map((r) => r.tenant_id));
    expect(await subs(ownerA)).toEqual([a]);
    expect(await subs(staffA)).toEqual([]); // staff can't see billing
    expect((await subs(admin)).sort()).toEqual([a, b].sort());

    const settings = (u: string) => asUser(u, async (c) => (await c.query("select 1 from public.platform_settings")).rowCount);
    expect(await settings(ownerA)).toBe(0);
    expect(await settings(admin)).toBe(1);

    await expect(asUser(admin, (c) => c.query("update public.subscriptions set plan_code = 'scale'"))).rejects.toThrow(/permission denied/);
    await expect(asUser(ownerA, (c) => c.query("update public.plans set price_paise = 0"))).rejects.toThrow(/permission denied/);
  });
});
