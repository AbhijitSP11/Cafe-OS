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

export async function createSlot(
  tenantId: string,
  capacity: number,
  opts: { method?: "pickup" | "delivery"; cutoffAt?: string | null; status?: string } = {},
) {
  const { rows } = await pool.query(
    `insert into public.fulfilment_slots (tenant_id, method, slot_date, starts_at, ends_at, capacity, cutoff_at, status)
     values ($1, $2, current_date, now() + interval '2 hours', now() + interval '3 hours', $3, $4, $5) returning id`,
    [tenantId, opts.method ?? "pickup", capacity, opts.cutoffAt ?? null, opts.status ?? "open"],
  );
  return rows[0].id as string;
}

export async function slotCounts(slotId: string) {
  const { rows } = await pool.query(
    "select capacity, reserved_count, committed_count from public.fulfilment_slots where id = $1",
    [slotId],
  );
  return rows[0] as { capacity: number; reserved_count: number; committed_count: number };
}

export async function enableDelivery(tenantId: string, feePaise = 4000) {
  await pool.query(
    "update public.tenant_settings set delivery_enabled = true, delivery_fee_paise = $2 where tenant_id = $1",
    [tenantId, feePaise],
  );
}

export function placeOrder(args: {
  tenantId: string;
  key?: string;
  phone?: string;
  name?: string;
  items: { product_id: string; quantity: number }[];
  method?: "pickup" | "delivery";
  slotId: string;
  address?: string | null;
  notes?: string | null;
}) {
  return asService(async (c) => {
    const { rows } = await c.query(
      "select * from public.place_order($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7, $8, 'simulator')",
      [
        args.tenantId,
        args.key ?? holdKey(),
        JSON.stringify({ phone: args.phone ?? "+919800000001", name: args.name ?? "Asha" }),
        JSON.stringify(args.items),
        args.method ?? "pickup",
        args.slotId,
        args.address ?? null,
        args.notes ?? null,
      ],
    );
    return rows[0];
  });
}

export function transition(tenantId: string, orderId: string, to: string, note: string | null = null) {
  return asService(async (c) => {
    const { rows } = await c.query("select * from public.transition_order($1, $2, $3, 'owner', null, $4)", [
      tenantId,
      orderId,
      to,
      note,
    ]);
    return rows[0];
  });
}
