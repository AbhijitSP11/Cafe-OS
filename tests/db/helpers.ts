import { Pool, type PoolClient } from "pg";
import { randomUUID } from "node:crypto";

export const pool = new Pool({
  connectionString:
    process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/batchflow_test",
  max: 40,
});

type Fn<T> = (c: PoolClient) => Promise<T>;

async function withRole<T>(role: "authenticated" | "anon" | "service_role", sub: string | null, fn: Fn<T>) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${role}`);
    if (sub) {
      await c.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub, role }),
      ]);
    }
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export const asUser = <T>(userId: string, fn: Fn<T>) => withRole("authenticated", userId, fn);
export const asAnon = <T>(fn: Fn<T>) => withRole("anon", null, fn);
export const asService = <T>(fn: Fn<T>) => withRole("service_role", null, fn);

export async function createUser(email = `${randomUUID()}@test.local`) {
  const { rows } = await pool.query("insert into auth.users (email) values ($1) returning id", [email]);
  return rows[0].id as string;
}

export async function createTenant(opts: { status?: string } = {}) {
  const slug = `t-${randomUUID().slice(0, 8)}`;
  const { rows } = await pool.query(
    "insert into public.tenants (slug, name, status) values ($1, $2, $3) returning id",
    [slug, `Tenant ${slug}`, opts.status ?? "active"],
  );
  const id = rows[0].id as string;
  await pool.query("insert into public.tenant_settings (tenant_id, upi_id) values ($1, 'shop@okaxis')", [id]);
  return id;
}

export async function addMember(tenantId: string, userId: string, role: "owner" | "staff") {
  await pool.query("insert into public.tenant_users (tenant_id, user_id, role) values ($1, $2, $3)", [
    tenantId,
    userId,
    role,
  ]);
}

export async function createBatch(
  tenantId: string,
  capacity: number,
  opts: { productStatus?: string; cutoffAt?: string | null; batchStatus?: string } = {},
) {
  const p = await pool.query(
    "insert into public.products (tenant_id, name, price_paise, status) values ($1, 'Panwich', 14900, $2) returning id",
    [tenantId, opts.productStatus ?? "active"],
  );
  const b = await pool.query(
    `insert into public.inventory_batches (tenant_id, product_id, batch_date, total_capacity, cutoff_at, status)
     values ($1, $2, current_date, $3, $4, $5) returning id`,
    [tenantId, p.rows[0].id, capacity, opts.cutoffAt ?? null, opts.batchStatus ?? "open"],
  );
  return { productId: p.rows[0].id as string, batchId: b.rows[0].id as string };
}

export async function batchCounts(batchId: string) {
  const { rows } = await pool.query(
    "select total_capacity, reserved_qty, committed_qty from public.inventory_batches where id = $1",
    [batchId],
  );
  return rows[0] as { total_capacity: number; reserved_qty: number; committed_qty: number };
}

export function reserve(tenantId: string, holdKey: string, items: { batch_id: string; quantity: number }[], ttl?: number) {
  return asService((c) =>
    c.query("select * from public.reserve_inventory($1, $2, $3::jsonb, $4)", [
      tenantId,
      holdKey,
      JSON.stringify(items),
      ttl ?? null,
    ]),
  );
}

export const holdKey = () => `hold_${randomUUID()}`;
