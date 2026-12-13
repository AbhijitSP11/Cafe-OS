import { afterAll, describe, expect, it } from "vitest";
import {
  addMember, asService, asUser, batchCounts, createBatch, createSlot, createTenant, createUser,
  placeOrder, pool, slotCounts, transition,
} from "./helpers";

afterAll(() => pool.end());

const UTR = () => String(Math.floor(1e11 + Math.random() * 9e11));

const submit = (tenantId: string, orderId: string, utr: string, path: string | null = null) =>
  asService(async (c) => (await c.query("select * from public.submit_payment($1, $2, $3, $4)", [tenantId, orderId, utr, path])).rows[0]);

const verify = (tenantId: string, subId: string, userId: string | null = null) =>
  asService(async (c) => (await c.query("select * from public.verify_payment($1, $2, 'owner', $3)", [tenantId, subId, userId])).rows[0]);

const reject = (tenantId: string, subId: string, reason: string | null) =>
  asService(async (c) => (await c.query("select * from public.reject_payment($1, $2, 'owner', null, $3)", [tenantId, subId, reason])).rows[0]);

async function setup(capacity = 5) {
  const t = await createTenant();
  const { productId, batchId } = await createBatch(t, capacity);
  const slotId = await createSlot(t, capacity);
  const order = await placeOrder({ tenantId: t, items: [{ product_id: productId, quantity: 2 }], slotId });
  return { t, productId, batchId, slotId, order };
}

const orderRow = async (id: string) => (await pool.query("select * from public.orders where id = $1", [id])).rows[0];

describe("submit_payment", () => {
  it("moves the order to review and keeps its holds past the payment window", async () => {
    const { t, batchId, order } = await setup();
    const sub = await submit(t, order.id, "1234 5678 9012", `${t}/${order.id}/a.png`);
    expect(sub).toMatchObject({ status: "submitted", utr: "123456789012", amount_paise: order.total_paise, duplicate_of_order_id: null });

    const o = await orderRow(order.id);
    expect(o).toMatchObject({ status: "payment_review", payment_status: "submitted", expires_at: null });
    const holds = await pool.query("select status, expires_at > now() + interval '3 hours' as long from public.inventory_reservations where hold_key = $1", [order.hold_key]);
    expect(holds.rows).toEqual([{ status: "payment_submitted", long: true }]);
    const slot = await pool.query("select status from public.slot_reservations where hold_key = $1", [order.hold_key]);
    expect(slot.rows[0].status).toBe("payment_submitted");
    expect((await batchCounts(batchId)).reserved_qty).toBe(2);

    // An order under review is never expired by the sweeper.
    await asService((c) => c.query("select public.expire_hold($1, $2)", [t, order.hold_key]));
    expect((await orderRow(order.id)).status).toBe("payment_review");
  });

  it("is idempotent for the same UTR and refuses a second UTR while under review", async () => {
    const { t, order } = await setup();
    const utr = UTR();
    const a = await submit(t, order.id, utr);
    const b = await submit(t, order.id, utr);
    expect(b.id).toBe(a.id);
    await expect(submit(t, order.id, UTR())).rejects.toThrow(/already_submitted/);
  });

  it("rejects malformed UTRs, expired orders and orders not awaiting payment", async () => {
    const { t, order } = await setup();
    await expect(submit(t, order.id, "12345")).rejects.toThrow(/invalid_utr/);
    await pool.query("update public.orders set expires_at = now() - interval '1 second' where id = $1", [order.id]);
    await expect(submit(t, order.id, UTR())).rejects.toThrow(/order_expired/);

    const other = await setup();
    await transition(other.t, other.order.id, "cancelled", "customer_request");
    await expect(submit(other.t, other.order.id, UTR())).rejects.toThrow(/payment_not_expected/);
  });

  it("flags a UTR already used on another order without blocking it", async () => {
    const t = await createTenant();
    const { productId } = await createBatch(t, 10);
    const slotId = await createSlot(t, 10);
    const first = await placeOrder({ tenantId: t, items: [{ product_id: productId, quantity: 1 }], slotId });
    const second = await placeOrder({ tenantId: t, phone: "+919800000002", items: [{ product_id: productId, quantity: 1 }], slotId });
    const utr = UTR();
    await submit(t, first.id, utr);
    const dup = await submit(t, second.id, utr);
    expect(dup.duplicate_of_order_id).toBe(first.id);
    expect(dup.status).toBe("submitted");
  });

  it("does not leak duplicate flags across businesses", async () => {
    const a = await setup();
    const b = await setup();
    const utr = UTR();
    await submit(a.t, a.order.id, utr);
    expect((await submit(b.t, b.order.id, utr)).duplicate_of_order_id).toBeNull();
  });
});

describe("verify_payment", () => {
  it("confirms the order, commits stock and slot, and is idempotent", async () => {
    const { t, batchId, slotId, order } = await setup();
    const owner = await createUser();
    const sub = await submit(t, order.id, UTR());
    const o = await verify(t, sub.id, owner);
    expect(o).toMatchObject({ status: "confirmed", payment_status: "verified" });
    expect(o.confirmed_at).not.toBeNull();
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0, committed_qty: 2 });
    expect(await slotCounts(slotId)).toMatchObject({ reserved_count: 0, committed_count: 1 });
    const s = (await pool.query("select status, reviewed_by from public.payment_submissions where id = $1", [sub.id])).rows[0];
    expect(s).toEqual({ status: "verified", reviewed_by: owner });

    const again = await verify(t, sub.id, owner);
    expect(again.status).toBe("confirmed");
    expect((await batchCounts(batchId)).committed_qty).toBe(2);
  });

  it("never lets one UTR pay for two orders", async () => {
    const t = await createTenant();
    const { productId } = await createBatch(t, 10);
    const slotId = await createSlot(t, 10);
    const first = await placeOrder({ tenantId: t, items: [{ product_id: productId, quantity: 1 }], slotId });
    const second = await placeOrder({ tenantId: t, phone: "+919800000002", items: [{ product_id: productId, quantity: 1 }], slotId });
    const utr = UTR();
    const s1 = await submit(t, first.id, utr);
    const s2 = await submit(t, second.id, utr);
    await verify(t, s1.id);
    await expect(verify(t, s2.id)).rejects.toThrow(/utr_already_verified/);
    expect((await orderRow(second.id)).status).toBe("payment_review");
  });

  it("revalidates a lapsed hold and refuses to oversell", async () => {
    const { t, productId, slotId, batchId, order } = await setup(2);
    const sub = await submit(t, order.id, UTR());
    // The review window lapsed and the sweeper released the stock...
    await pool.query("update public.inventory_reservations set expires_at = now() - interval '1 second' where hold_key = $1", [order.hold_key]);
    await pool.query("update public.slot_reservations set expires_at = now() - interval '1 second' where hold_key = $1", [order.hold_key]);
    await asService((c) => c.query("select public.expire_hold($1, $2)", [t, order.hold_key]));
    expect((await batchCounts(batchId)).reserved_qty).toBe(0);
    // ...and someone else bought it.
    await placeOrder({ tenantId: t, phone: "+919800000009", items: [{ product_id: productId, quantity: 2 }], slotId });

    await expect(verify(t, sub.id)).rejects.toThrow(/capacity_unavailable/);
    expect((await orderRow(order.id)).status).toBe("payment_review");
    expect((await pool.query("select status from public.payment_submissions where id = $1", [sub.id])).rows[0].status).toBe("submitted");
  });

  it("confirms a lapsed hold when stock is still there", async () => {
    const { t, batchId, order } = await setup(5);
    const sub = await submit(t, order.id, UTR());
    await pool.query("update public.inventory_reservations set expires_at = now() - interval '1 second' where hold_key = $1", [order.hold_key]);
    await pool.query("update public.slot_reservations set expires_at = now() - interval '1 second' where hold_key = $1", [order.hold_key]);
    await asService((c) => c.query("select public.expire_hold($1, $2)", [t, order.hold_key]));
    expect((await verify(t, sub.id)).status).toBe("confirmed");
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0, committed_qty: 2 });
  });
});

describe("reject_payment", () => {
  it("needs a reason, then lets the customer resubmit", async () => {
    const { t, batchId, order } = await setup();
    const sub = await submit(t, order.id, UTR());
    await expect(reject(t, sub.id, " ")).rejects.toThrow(/reason_required/);
    const o = await reject(t, sub.id, "UTR not found in bank statement");
    expect(o).toMatchObject({ status: "payment_rejected", payment_status: "rejected" });
    expect((await batchCounts(batchId)).reserved_qty).toBe(2); // still held for a retry

    await expect(verify(t, sub.id)).rejects.toThrow(/submission_closed/);
    const retry = await submit(t, order.id, UTR());
    expect((await orderRow(order.id)).status).toBe("payment_review");
    expect((await verify(t, retry.id)).status).toBe("confirmed");
  });

  it("cancelling an order under review releases its stock", async () => {
    const { t, batchId, slotId, order } = await setup();
    await submit(t, order.id, UTR());
    await transition(t, order.id, "cancelled", "payment_issue");
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0, committed_qty: 0 });
    expect(await slotCounts(slotId)).toMatchObject({ reserved_count: 0 });
  });
});

describe("payment evidence access", () => {
  it("owners of the business see submissions; staff, other tenants and anon don't", async () => {
    const { t, order } = await setup();
    await submit(t, order.id, UTR());
    const owner = await createUser();
    const staff = await createUser();
    const outsider = await createUser();
    await addMember(t, owner, "owner");
    await addMember(t, staff, "staff");
    const other = await createTenant();
    await addMember(other, outsider, "owner");

    const count = (uid: string) =>
      asUser(uid, async (c) => (await c.query("select count(*)::int n from public.payment_submissions where tenant_id = $1", [t])).rows[0].n);
    expect(await count(owner)).toBe(1);
    expect(await count(staff)).toBe(0);
    expect(await count(outsider)).toBe(0);
  });

  it("only the service role can call the payment functions", async () => {
    const { t, order } = await setup();
    const owner = await createUser();
    await addMember(t, owner, "owner");
    await expect(
      asUser(owner, (c) => c.query("select public.submit_payment($1, $2, '123456789012')", [t, order.id])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(owner, (c) => c.query("insert into public.payment_submissions (tenant_id, order_id, amount_paise, utr) values ($1, $2, 1, '123456789012')", [t, order.id])),
    ).rejects.toThrow(/permission denied/);
  });
});
