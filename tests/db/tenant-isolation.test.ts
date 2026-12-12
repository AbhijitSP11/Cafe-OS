import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, asAnon, asService, asUser, createBatch, createTenant, createUser, pool } from "./helpers";

let tenantA: string, tenantB: string;
let ownerA: string, staffA: string, ownerB: string, outsider: string, admin: string;

beforeAll(async () => {
  tenantA = await createTenant();
  tenantB = await createTenant();
  ownerA = await createUser();
  staffA = await createUser();
  ownerB = await createUser();
  outsider = await createUser();
  admin = await createUser();
  await addMember(tenantA, ownerA, "owner");
  await addMember(tenantA, staffA, "staff");
  await addMember(tenantB, ownerB, "owner");
  await pool.query("insert into public.platform_admins (user_id) values ($1)", [admin]);
  await createBatch(tenantA, 10);
  await createBatch(tenantB, 10);
});

afterAll(() => pool.end());

describe("tenant isolation (RLS)", () => {
  const tables = ["tenants", "tenant_settings", "tenant_users", "products", "inventory_batches"] as const;

  it.each(tables)("Tenant A owner cannot read Tenant B rows in %s", async (table) => {
    const col = table === "tenants" ? "id" : "tenant_id";
    const rows = await asUser(ownerA, async (c) => (await c.query(`select ${col} as t from public.${table}`)).rows);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.t === tenantA)).toBe(true);
  });

  it("a signed-in user with no membership sees no tenant data", async () => {
    for (const table of tables) {
      const rows = await asUser(outsider, async (c) => (await c.query(`select 1 from public.${table}`)).rows);
      expect(rows, table).toHaveLength(0);
    }
  });

  it("anonymous requests are refused outright", async () => {
    await expect(asAnon((c) => c.query("select * from public.tenants"))).rejects.toThrow(/permission denied/);
    await expect(asAnon((c) => c.query("select * from public.tenant_settings"))).rejects.toThrow(/permission denied/);
  });

  it("Tenant A owner cannot update Tenant B settings", async () => {
    const res = await asUser(ownerA, (c) =>
      c.query("update public.tenant_settings set description = 'hacked' where tenant_id = $1", [tenantB]),
    );
    expect(res.rowCount).toBe(0);
    const { rows } = await pool.query("select description from public.tenant_settings where tenant_id = $1", [tenantB]);
    expect(rows[0].description).toBeNull();
  });

  it("platform admin can read every tenant", async () => {
    const rows = await asUser(admin, async (c) => (await c.query("select id from public.tenants")).rows);
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(tenantA);
    expect(ids).toContain(tenantB);
  });

  it("suspending a tenant removes member access", async () => {
    const t = await createTenant({ status: "suspended" });
    const u = await createUser();
    await addMember(t, u, "owner");
    const rows = await asUser(u, async (c) => (await c.query("select 1 from public.tenant_settings")).rows);
    expect(rows).toHaveLength(0);
  });
});

describe("role permissions", () => {
  it("owner can edit business settings", async () => {
    const res = await asUser(ownerA, (c) =>
      c.query("update public.tenant_settings set description = 'Fresh panwiches' where tenant_id = $1", [tenantA]),
    );
    expect(res.rowCount).toBe(1);
  });

  it("kitchen staff can read but not edit settings (no UPI changes)", async () => {
    const read = await asUser(staffA, async (c) => (await c.query("select upi_id from public.tenant_settings")).rows);
    expect(read).toHaveLength(1);
    const res = await asUser(staffA, (c) =>
      c.query("update public.tenant_settings set upi_id = 'thief@okaxis' where tenant_id = $1", [tenantA]),
    );
    expect(res.rowCount).toBe(0);
  });

  it("owners cannot mark their own WhatsApp integration as production", async () => {
    await expect(
      asUser(ownerA, (c) =>
        c.query("update public.tenant_settings set whatsapp_status = 'production' where tenant_id = $1", [tenantA]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("users cannot change their own role or join another tenant", async () => {
    await expect(
      asUser(staffA, (c) => c.query("update public.tenant_users set role = 'owner' where user_id = $1", [staffA])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(outsider, (c) =>
        c.query("insert into public.tenant_users (tenant_id, user_id, role) values ($1, $2, 'owner')", [tenantA, outsider]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("owners cannot write reserved or committed quantities directly", async () => {
    await expect(
      asUser(ownerA, (c) => c.query("update public.inventory_batches set reserved_qty = 0 where tenant_id = $1", [tenantA])),
    ).rejects.toThrow(/permission denied/);
  });

  it("staff cannot create products", async () => {
    await expect(
      asUser(staffA, (c) =>
        c.query("insert into public.products (tenant_id, name, price_paise) values ($1, 'x', 100)", [tenantA]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("my_permissions reflects the role", async () => {
    const perms = async (u: string) =>
      (await asUser(u, (c) => c.query("select * from public.my_permissions($1)", [tenantA]))).rows.map(
        (r) => r.my_permissions,
      );
    expect(await perms(ownerA)).toContain("payments.verify");
    const staff = await perms(staffA);
    expect(staff).toContain("kitchen.operate");
    expect(staff).not.toContain("payments.verify");
    expect(staff).not.toContain("settings.manage");
    expect(await perms(ownerB)).toHaveLength(0);
  });

  it("signed-in users cannot call reservation functions directly", async () => {
    await expect(
      asUser(ownerA, (c) => c.query("select public.reserve_inventory($1, 'hold_xxxxxxxx', '[]'::jsonb)", [tenantA])),
    ).rejects.toThrow(/permission denied/);
    await expect(asService((c) => c.query("select 1"))).resolves.toBeTruthy();
  });
});
