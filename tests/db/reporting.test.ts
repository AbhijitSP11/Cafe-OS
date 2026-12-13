import { afterAll, describe, expect, it } from "vitest";
import { addMember, asService, asUser, createBatch, createSlot, createTenant, createUser, placeOrder, pool, transition } from "./helpers";

afterAll(() => pool.end());

const report = (t: string, from: string, to: string) =>
  asService(async (c) => (await c.query("select public.report_summary($1, $2, $3) r", [t, from, to])).rows[0].r);
const localToday = async (t: string) =>
  (await pool.query("select (now() at time zone timezone)::date::text d from public.tenant_settings where tenant_id = $1", [t])).rows[0].d as string;

async function confirm(t: string, id: string) {
  await pool.query("update public.orders set status = 'payment_review' where id = $1", [id]);
  await transition(t, id, "confirmed");
}

describe("report_summary", () => {
  it("counts only payment-approved orders as sales", async () => {
    const t = await createTenant();
    const { productId } = await createBatch(t, 20);
    const slotId = await createSlot(t, 20);
    const a = await placeOrder({ tenantId: t, phone: "+919800000001", items: [{ product_id: productId, quantity: 2 }], slotId });
    const b = await placeOrder({ tenantId: t, phone: "+919800000002", items: [{ product_id: productId, quantity: 1 }], slotId });
    const c = await placeOrder({ tenantId: t, phone: "+919800000003", items: [{ product_id: productId, quantity: 3 }], slotId });
    await placeOrder({ tenantId: t, phone: "+919800000004", items: [{ product_id: productId, quantity: 1 }], slotId }); // stays pending
    await confirm(t, a.id);
    await confirm(t, b.id);
    await transition(t, b.id, "cancelled", "customer_request");
    await confirm(t, c.id);
    await transition(t, c.id, "preparing");

    const day = await localToday(t);
    const r = await report(t, day, day);
    expect(r).toMatchObject({
      orders_total: 4,
      orders_confirmed: 2,
      sales_paise: 5 * 14900,
      avg_order_paise: Math.round((5 * 14900) / 2),
      pending_count: 1,
      pending_paise: 14900,
      cancelled: 1,
      fulfilment: { pickup: 2, delivery: 0 },
    });
    expect(r.daily).toEqual([{ date: day, orders: 4, confirmed: 2, sales_paise: 5 * 14900 }]);
    expect(r.products).toEqual([expect.objectContaining({ name: "Panwich", qty: 5, sales_paise: 5 * 14900 })]);
    expect(r.batches[0]).toMatchObject({ capacity: 20, committed: 5, reserved: 1 });
  });

  it("fills every day in the range and keeps tenants apart", async () => {
    const t = await createTenant();
    const other = await createTenant();
    const { productId } = await createBatch(other, 5);
    const slotId = await createSlot(other, 5);
    await placeOrder({ tenantId: other, items: [{ product_id: productId, quantity: 1 }], slotId });
    const day = await localToday(t);
    const from = (await pool.query("select ($1::date - 6)::text d", [day])).rows[0].d;
    const r = await report(t, from, day);
    expect(r.daily).toHaveLength(7);
    expect(r.orders_total).toBe(0);
    await expect(report(t, day, from)).rejects.toThrow(/invalid_range/);
  });

  it("is callable by the service role only", async () => {
    const t = await createTenant();
    const owner = await createUser();
    await addMember(t, owner, "owner");
    await expect(asUser(owner, (c) => c.query("select public.report_summary($1, current_date, current_date)", [t]))).rejects.toThrow(/permission denied/);
  });
});

describe("nightly summaries", () => {
  it("schedules one job per active tenant per day, idempotently", async () => {
    const t = await createTenant();
    await asService((c) => c.query("select public.schedule_nightly_summaries()"));
    const again = await asService(async (c) => (await c.query("select public.schedule_nightly_summaries() n")).rows[0].n);
    const jobs = await pool.query("select payload->>'date' d, run_at from public.background_jobs where job_type = 'report.nightly' and tenant_id = $1", [t]);
    expect(jobs.rows).toHaveLength(1);
    expect(jobs.rows[0].d).toBe(await localToday(t));
    expect(again).toBe(0);
    // 9 PM in the tenant's timezone.
    const hour = (await pool.query("select extract(hour from $1::timestamptz at time zone 'Asia/Kolkata')::int h", [jobs.rows[0].run_at])).rows[0].h;
    expect(hour).toBe(21);
  });

  it("owners read summaries, staff don't", async () => {
    const t = await createTenant();
    await pool.query("insert into public.daily_summaries (tenant_id, summary_date, data) values ($1, current_date, '{}')", [t]);
    const owner = await createUser();
    const staff = await createUser();
    await addMember(t, owner, "owner");
    await addMember(t, staff, "staff");
    const n = (u: string) => asUser(u, async (c) => (await c.query("select count(*)::int n from public.daily_summaries where tenant_id = $1", [t])).rows[0].n);
    expect(await n(owner)).toBe(1);
    expect(await n(staff)).toBe(0);
  });
});
