import { afterAll, describe, expect, it } from "vitest";
import {
  asService, batchCounts, createBatch, createSlot, createTenant, holdKey, placeOrder, pool, slotCounts,
} from "./helpers";

// Concurrency testing (Phase 6): many callers at once against the operations
// that must stay correct under races. Each test fires requests in parallel on
// separate connections and checks the database invariants afterwards.

afterAll(() => pool.end());

const settle = <T>(n: number, fn: (i: number) => Promise<T>) => Promise.allSettled(Array.from({ length: n }, (_, i) => fn(i)));
const ok = <T>(r: PromiseSettledResult<T>[]) => r.filter((x): x is PromiseFulfilledResult<T> => x.status === "fulfilled").map((x) => x.value);
const utr = (i = 0) => String(100000000000 + Math.floor(Math.random() * 8e11) + i);

describe("orders under load", () => {
  it("30 customers racing for 7 units across two products never oversell stock or slot", async () => {
    const t = await createTenant();
    const a = await createBatch(t, 4);
    const b = await createBatch(t, 3);
    const slotId = await createSlot(t, 100);
    const results = await settle(30, (i) =>
      placeOrder({
        tenantId: t,
        phone: `+9198000${String(10000 + i)}`,
        items: [{ product_id: i % 2 ? a.productId : b.productId, quantity: 1 }],
        slotId,
      }),
    );
    expect(ok(results)).toHaveLength(7);
    expect(await batchCounts(a.batchId)).toMatchObject({ reserved_qty: 4, committed_qty: 0 });
    expect(await batchCounts(b.batchId)).toMatchObject({ reserved_qty: 3, committed_qty: 0 });
    expect((await slotCounts(slotId)).reserved_count).toBe(7);
  });

  it("the same order request sent 10 times at once creates one order", async () => {
    const t = await createTenant();
    const { productId, batchId } = await createBatch(t, 10);
    const slotId = await createSlot(t, 10);
    const key = holdKey();
    const results = await settle(10, () => placeOrder({ tenantId: t, key, items: [{ product_id: productId, quantity: 2 }], slotId }));
    const ids = new Set(ok(results).map((o) => o.id));
    expect(ids.size).toBe(1);
    const { rows } = await pool.query("select count(*)::int as n from public.orders where tenant_id = $1", [t]);
    expect(rows[0].n).toBe(1);
    expect((await batchCounts(batchId)).reserved_qty).toBe(2);
  });
});

describe("payments under load", () => {
  async function inReview(capacity = 5) {
    const t = await createTenant();
    const { productId, batchId } = await createBatch(t, capacity);
    const slotId = await createSlot(t, capacity);
    const order = await placeOrder({ tenantId: t, items: [{ product_id: productId, quantity: 2 }], slotId });
    const sub = await asService(async (c) => (await c.query("select * from public.submit_payment($1, $2, $3, null)", [t, order.id, utr()])).rows[0]);
    return { t, batchId, slotId, order, sub };
  }

  it("two owners approving the same payment at once confirm it exactly once", async () => {
    const { t, batchId, slotId, order, sub } = await inReview();
    await settle(6, () =>
      asService((c) => c.query("select * from public.verify_payment($1, $2, 'owner', null)", [t, sub.id])),
    );
    const o = (await pool.query("select status, payment_status from public.orders where id = $1", [order.id])).rows[0];
    expect(o).toEqual({ status: "confirmed", payment_status: "verified" });
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0, committed_qty: 2 });
    expect(await slotCounts(slotId)).toMatchObject({ reserved_count: 0, committed_count: 1 });
    const events = await pool.query("select count(*)::int as n from public.order_events where order_id = $1 and to_status = 'confirmed'", [order.id]);
    expect(events.rows[0].n).toBe(1);
  });

  it("approve and reject racing on one payment leave a single consistent outcome", async () => {
    const { t, order, sub } = await inReview();
    await Promise.allSettled([
      asService((c) => c.query("select * from public.verify_payment($1, $2, 'owner', null)", [t, sub.id])),
      asService((c) => c.query("select * from public.reject_payment($1, $2, 'owner', null, 'not_received')", [t, sub.id])),
    ]);
    const o = (await pool.query("select status, payment_status from public.orders where id = $1", [order.id])).rows[0];
    const s = (await pool.query("select status from public.payment_submissions where id = $1", [sub.id])).rows[0];
    const consistent =
      (o.status === "confirmed" && o.payment_status === "verified" && s.status === "verified") ||
      (o.status === "payment_rejected" && o.payment_status === "rejected" && s.status === "rejected");
    expect(consistent, JSON.stringify({ o, s })).toBe(true);
  });

  it("the same UTR used on two orders at once can be verified for only one", async () => {
    const t = await createTenant();
    const { productId } = await createBatch(t, 10);
    const slotId = await createSlot(t, 10);
    const o1 = await placeOrder({ tenantId: t, phone: "+919800000101", items: [{ product_id: productId, quantity: 1 }], slotId });
    const o2 = await placeOrder({ tenantId: t, phone: "+919800000102", items: [{ product_id: productId, quantity: 1 }], slotId });
    const shared = utr();
    const subs = ok(await settle(2, (i) =>
      asService(async (c) => (await c.query("select * from public.submit_payment($1, $2, $3, null)", [t, [o1, o2][i].id, shared])).rows[0]),
    ));
    expect(subs).toHaveLength(2);
    expect(subs.some((s) => s.duplicate_of_order_id)).toBe(true);
    const verified = ok(await Promise.allSettled(
      subs.map((s) => asService((c) => c.query("select * from public.verify_payment($1, $2, 'owner', null)", [t, s.id]))),
    ));
    expect(verified).toHaveLength(1);
  });
});

describe("background work under load", () => {
  it("parallel runners schedule one nightly summary per business per day", async () => {
    const t = await createTenant();
    await pool.query("update public.tenant_settings set summary_hour = 0 where tenant_id = $1", [t]);
    await settle(8, () => asService((c) => c.query("select public.schedule_nightly_summaries()")));
    const { rows } = await pool.query(
      "select count(*)::int as n from public.background_jobs where tenant_id = $1 and job_type = 'report.nightly'",
      [t],
    );
    expect(rows[0].n).toBe(1);
  });

  it("a WhatsApp message delivered many times at once is stored once", async () => {
    const t = await createTenant();
    const id = `wamid.${holdKey()}`;
    await settle(10, () =>
      asService((c) =>
        c.query(
          `insert into public.whatsapp_inbound (tenant_id, wa_message_id, from_phone, message_type, payload)
           values ($1, $2, '+919800000001', 'text', '{}') on conflict (wa_message_id) do nothing`,
          [t, id],
        ),
      ),
    );
    const { rows } = await pool.query("select count(*)::int as n from public.whatsapp_inbound where wa_message_id = $1", [id]);
    expect(rows[0].n).toBe(1);
  });
});
