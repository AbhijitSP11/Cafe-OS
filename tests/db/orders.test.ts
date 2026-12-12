import { afterAll, describe, expect, it } from "vitest";
import {
  addMember, asService, asUser, batchCounts, createBatch, createSlot, createTenant, createUser,
  enableDelivery, holdKey, placeOrder, pool, slotCounts, transition,
} from "./helpers";

afterAll(() => pool.end());

const due = (orderId: string) =>
  Promise.all([
    pool.query("update public.orders set expires_at = now() - interval '1 second' where id = $1", [orderId]),
    pool.query(
      "update public.inventory_reservations set expires_at = now() - interval '1 second' where hold_key = (select hold_key from public.orders where id = $1)",
      [orderId],
    ),
    pool.query(
      "update public.slot_reservations set expires_at = now() - interval '1 second' where hold_key = (select hold_key from public.orders where id = $1)",
      [orderId],
    ),
  ]);

describe("place_order", () => {
  it("reserves stock and slot, snapshots prices and totals", async () => {
    const t = await createTenant();
    const { productId, batchId } = await createBatch(t, 10);
    const slotId = await createSlot(t, 5);
    const order = await placeOrder({ tenantId: t, items: [{ product_id: productId, quantity: 3 }], slotId, notes: "less spicy" });
    expect(order.status).toBe("payment_pending");
    expect(order.payment_status).toBe("awaiting_submission");
    expect(order.subtotal_paise).toBe(3 * 14900);
    expect(order.total_paise).toBe(3 * 14900);
    expect(order.order_number).toBe(1001);
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 3 });
    expect(await slotCounts(slotId)).toMatchObject({ reserved_count: 1 });

    // Price changes later don't touch the order.
    await pool.query("update public.products set price_paise = 99900 where id = $1", [productId]);
    const { rows } = await pool.query("select unit_price_paise, line_total_paise from public.order_items where order_id = $1", [order.id]);
    expect(rows[0]).toEqual({ unit_price_paise: 14900, line_total_paise: 44700 });

    const events = await pool.query("select to_status from public.order_events where order_id = $1 order by id", [order.id]);
    expect(events.rows.map((r) => r.to_status)).toEqual(["reserved", "payment_pending"]);
  });

  it("the same idempotency key never creates a second order", async () => {
    const t = await createTenant();
    const { productId, batchId } = await createBatch(t, 10);
    const slotId = await createSlot(t, 5);
    const key = holdKey();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => placeOrder({ tenantId: t, key, items: [{ product_id: productId, quantity: 2 }], slotId })),
    );
    expect(new Set(results.map((o) => o.id)).size).toBe(1);
    const { rows } = await pool.query("select count(*)::int n from public.orders where tenant_id = $1", [t]);
    expect(rows[0].n).toBe(1);
    expect((await batchCounts(batchId)).reserved_qty).toBe(2);
    expect((await slotCounts(slotId)).reserved_count).toBe(1);
  });

  it("a full slot rejects new orders under concurrency", async () => {
    const t = await createTenant();
    const { productId } = await createBatch(t, 100);
    const slotId = await createSlot(t, 3);
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) =>
        placeOrder({ tenantId: t, phone: `+9198000000${10 + i}`, items: [{ product_id: productId, quantity: 1 }], slotId }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    const reasons = results.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason));
    expect(reasons.every((r) => /slot_unavailable/.test(r))).toBe(true);
    expect(await slotCounts(slotId)).toMatchObject({ reserved_count: 3 });
  });

  it("last unit of stock goes to exactly one order, and losers keep no slot", async () => {
    const t = await createTenant();
    const { productId, batchId } = await createBatch(t, 1);
    const slotId = await createSlot(t, 50);
    const results = await Promise.allSettled(
      Array.from({ length: 15 }, (_, i) =>
        placeOrder({ tenantId: t, phone: `+9198000001${10 + i}`, items: [{ product_id: productId, quantity: 1 }], slotId }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await batchCounts(batchId)).reserved_qty).toBe(1);
    expect((await slotCounts(slotId)).reserved_count).toBe(1);
  });

  it("rejects unavailable products, wrong-method slots and missing delivery address", async () => {
    const t = await createTenant();
    const { productId } = await createBatch(t, 10, { productStatus: "paused" });
    const active = await createBatch(t, 10);
    const pickup = await createSlot(t, 5);
    const delivery = await createSlot(t, 5, { method: "delivery" });
    await expect(placeOrder({ tenantId: t, items: [{ product_id: productId, quantity: 1 }], slotId: pickup })).rejects.toThrow(/product_unavailable/);
    await expect(
      placeOrder({ tenantId: t, items: [{ product_id: active.productId, quantity: 1 }], slotId: pickup, method: "delivery", address: "x" }),
    ).rejects.toThrow(/method_disabled/);
    await enableDelivery(t);
    await expect(
      placeOrder({ tenantId: t, items: [{ product_id: active.productId, quantity: 1 }], slotId: delivery, method: "delivery" }),
    ).rejects.toThrow(/delivery address required/);
    const ok = await placeOrder({
      tenantId: t, items: [{ product_id: active.productId, quantity: 1 }], slotId: delivery, method: "delivery", address: "12 MG Road",
    });
    expect(ok.delivery_fee_paise).toBe(4000);
    expect(ok.total_paise).toBe(14900 + 4000);
  });

  it("rejects a slot past its cut-off and a tenant that isn't live", async () => {
    const t = await createTenant();
    const { productId } = await createBatch(t, 10);
    const closed = await createSlot(t, 5, { cutoffAt: new Date(Date.now() - 1000).toISOString() });
    await expect(placeOrder({ tenantId: t, items: [{ product_id: productId, quantity: 1 }], slotId: closed })).rejects.toThrow(/slot_unavailable/);
    const t2 = await createTenant({ status: "onboarding" });
    const b2 = await createBatch(t2, 10);
    const s2 = await createSlot(t2, 5);
    await expect(placeOrder({ tenantId: t2, items: [{ product_id: b2.productId, quantity: 1 }], slotId: s2 })).rejects.toThrow(/business_closed/);
  });

  it("can't order another tenant's product or slot", async () => {
    const t1 = await createTenant();
    const t2 = await createTenant();
    const foreign = await createBatch(t2, 10);
    const foreignSlot = await createSlot(t2, 5);
    const ownSlot = await createSlot(t1, 5);
    await expect(placeOrder({ tenantId: t1, items: [{ product_id: foreign.productId, quantity: 1 }], slotId: ownSlot })).rejects.toThrow(/product_unavailable/);
    const own = await createBatch(t1, 10);
    await expect(placeOrder({ tenantId: t1, items: [{ product_id: own.productId, quantity: 1 }], slotId: foreignSlot })).rejects.toThrow(/slot_unavailable/);
  });

  it("one customer record per phone per tenant", async () => {
    const t = await createTenant();
    const { productId } = await createBatch(t, 10);
    const slotId = await createSlot(t, 5);
    await placeOrder({ tenantId: t, phone: "+919811111111", name: "Ravi", items: [{ product_id: productId, quantity: 1 }], slotId });
    await placeOrder({ tenantId: t, phone: "+919811111111", name: "Ravi K", items: [{ product_id: productId, quantity: 1 }], slotId });
    const { rows } = await pool.query("select name from public.customers where tenant_id = $1", [t]);
    expect(rows).toEqual([{ name: "Ravi K" }]);
  });
});

describe("order state machine", () => {
  async function setup(capacity = 5) {
    const t = await createTenant();
    const { productId, batchId } = await createBatch(t, capacity);
    const slotId = await createSlot(t, 5);
    const order = await placeOrder({ tenantId: t, items: [{ product_id: productId, quantity: 2 }], slotId });
    return { t, productId, batchId, slotId, order };
  }

  it("rejects transitions that aren't allowed", async () => {
    const { t, order } = await setup();
    await expect(transition(t, order.id, "preparing")).rejects.toThrow(/invalid_transition/);
    await expect(transition(t, order.id, "confirmed")).rejects.toThrow(/invalid_transition/);
    await expect(transition(t, order.id, "completed")).rejects.toThrow(/invalid_transition/);
  });

  it("cancelling releases stock and slot, and a cancelled order can't be prepared", async () => {
    const { t, order, batchId, slotId } = await setup();
    await transition(t, order.id, "cancelled", "customer_request");
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0, committed_qty: 0 });
    expect(await slotCounts(slotId)).toMatchObject({ reserved_count: 0 });
    await expect(transition(t, order.id, "preparing")).rejects.toThrow(/invalid_transition/);
    const { rows } = await pool.query("select cancel_reason from public.orders where id = $1", [order.id]);
    expect(rows[0].cancel_reason).toBe("customer_request");
  });

  it("confirming after payment review commits stock and slot exactly once", async () => {
    const { t, order, batchId, slotId } = await setup();
    await transition(t, order.id, "payment_review");
    await transition(t, order.id, "confirmed");
    await transition(t, order.id, "confirmed"); // idempotent
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0, committed_qty: 2 });
    expect(await slotCounts(slotId)).toMatchObject({ reserved_count: 0, committed_count: 1 });
    await transition(t, order.id, "preparing");
    await transition(t, order.id, "ready");
    await expect(transition(t, order.id, "dispatched")).rejects.toThrow(/only delivery/);
    await transition(t, order.id, "completed");
    const events = await pool.query("select from_status, to_status from public.order_events where order_id = $1 order by id", [order.id]);
    expect(events.rows.at(-1)).toEqual({ from_status: "ready", to_status: "completed" });
  });

  it("cancelling a confirmed order returns committed stock", async () => {
    const { t, order, batchId, slotId } = await setup();
    await transition(t, order.id, "payment_review");
    await transition(t, order.id, "confirmed");
    await transition(t, order.id, "cancelled", "out_of_stock");
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0, committed_qty: 0 });
    expect(await slotCounts(slotId)).toMatchObject({ committed_count: 0 });
  });

  it("an expired order whose stock was resold can't be confirmed", async () => {
    const { t, order, productId, slotId, batchId } = await setup(2);
    await due(order.id);
    expect((await asService((c) => c.query("select public.expire_hold($1, $2) e", [t, order.hold_key]))).rows[0].e).toBe(true);
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0 });
    // Someone else buys the freed units.
    await placeOrder({ tenantId: t, phone: "+919822222222", items: [{ product_id: productId, quantity: 2 }], slotId });
    await expect(transition(t, order.id, "payment_review")).rejects.toThrow(/invalid_transition/);
    const { rows } = await pool.query("select status from public.orders where id = $1", [order.id]);
    expect(rows[0].status).toBe("expired");
  });

  it("confirming a held-but-overdue order revalidates instead of trusting the hold", async () => {
    const { t, order, productId, slotId, batchId } = await setup(2);
    await transition(t, order.id, "payment_review");
    await due(order.id);
    await asService((c) => c.query("select public.expire_reservations($1, $2)", [t, order.hold_key]));
    await placeOrder({ tenantId: t, phone: "+919833333333", items: [{ product_id: productId, quantity: 2 }], slotId });
    await expect(transition(t, order.id, "confirmed")).rejects.toThrow(/capacity_unavailable/);
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 2, committed_qty: 0 });
  });

  it("expiry is idempotent and only touches orders still awaiting payment", async () => {
    const { t, order, batchId, slotId } = await setup();
    await due(order.id);
    const run = () => asService((c) => c.query("select public.expire_hold($1, $2) e", [t, order.hold_key]));
    const [a, b] = await Promise.all([run(), run()]);
    expect([a.rows[0].e, b.rows[0].e].filter(Boolean)).toHaveLength(1);
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0 });
    expect(await slotCounts(slotId)).toMatchObject({ reserved_count: 0 });

    const other = await setup();
    await transition(other.t, other.order.id, "payment_review");
    await transition(other.t, other.order.id, "confirmed");
    await due(other.order.id);
    await asService((c) => c.query("select public.expire_hold($1, $2)", [other.t, other.order.hold_key]));
    const { rows } = await pool.query("select status from public.orders where id = $1", [other.order.id]);
    expect(rows[0].status).toBe("confirmed");
  });

  it("the sweeper expires overdue orders whose job was lost", async () => {
    const { t, order } = await setup();
    await due(order.id);
    await asService((c) => c.query("select public.expire_due_holds()"));
    const { rows } = await pool.query("select status from public.orders where id = $1", [order.id]);
    expect(rows[0].status).toBe("expired");
    void t;
  });
});

describe("order and customer visibility", () => {
  it("staff see orders but not the customer directory; other tenants see nothing", async () => {
    const t = await createTenant();
    const owner = await createUser();
    const staff = await createUser();
    const outsider = await createUser();
    await addMember(t, owner, "owner");
    await addMember(t, staff, "staff");
    const other = await createTenant();
    await addMember(other, outsider, "owner");
    const { productId } = await createBatch(t, 5);
    const slotId = await createSlot(t, 5);
    await placeOrder({ tenantId: t, items: [{ product_id: productId, quantity: 1 }], slotId });

    const count = (u: string, table: string) =>
      asUser(u, async (c) => (await c.query(`select count(*)::int n from public.${table} where tenant_id = $1`, [t])).rows[0].n);
    expect(await count(owner, "orders")).toBe(1);
    expect(await count(owner, "customers")).toBe(1);
    expect(await count(staff, "orders")).toBe(1);
    expect(await count(staff, "order_items")).toBe(1);
    expect(await count(staff, "customers")).toBe(0);
    expect(await count(outsider, "orders")).toBe(0);
    expect(await count(outsider, "customers")).toBe(0);
  });

  it("nobody can write orders or slot counters directly", async () => {
    const t = await createTenant();
    const owner = await createUser();
    await addMember(t, owner, "owner");
    const slotId = await createSlot(t, 5);
    await expect(
      asUser(owner, (c) => c.query("update public.orders set status = 'confirmed' where tenant_id = $1", [t])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(owner, (c) => c.query("update public.fulfilment_slots set reserved_count = 0 where id = $1", [slotId])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(owner, (c) => c.query("select public.transition_order($1, gen_random_uuid(), 'cancelled', 'owner')", [t])),
    ).rejects.toThrow(/permission denied/);
  });
});
