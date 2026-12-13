import { afterAll, describe, expect, it } from "vitest";
import { addMember, asService, asUser, createBatch, createSlot, createTenant, createUser, holdKey, pool, transition } from "./helpers";

afterAll(() => pool.end());

async function order(source: "whatsapp" | "simulator") {
  const t = await createTenant();
  const { productId } = await createBatch(t, 5);
  const slotId = await createSlot(t, 5);
  const o = await asService(async (c) =>
    (await c.query(
      "select * from public.place_order($1, $2, $3::jsonb, $4::jsonb, 'pickup', $5, null, null, $6)",
      [t, holdKey(), JSON.stringify({ phone: "+919800000001", name: "Asha" }), JSON.stringify([{ product_id: productId, quantity: 1 }]), slotId, source],
    )).rows[0],
  );
  return { t, o };
}
const notes = async (orderId: string) =>
  (await pool.query("select kind, status from public.notifications where order_id = $1 order by created_at", [orderId])).rows;

describe("order notifications", () => {
  it("queues a WhatsApp update with a send job for customer-facing changes", async () => {
    const { t, o } = await order("whatsapp");
    expect(await notes(o.id)).toEqual([]); // reserved / payment_pending are told in the chat itself
    await transition(t, o.id, "cancelled", "out_of_stock");
    expect(await notes(o.id)).toEqual([{ kind: "order_cancelled", status: "pending" }]);
    const n = (await pool.query("select id from public.notifications where order_id = $1", [o.id])).rows[0];
    const job = await pool.query("select job_type, status from public.background_jobs where dedupe_key = $1", [`notification:${n.id}`]);
    expect(job.rows).toEqual([{ job_type: "notification.send", status: "queued" }]);
  });

  it("doesn't notify for simulator or dashboard orders", async () => {
    const { t, o } = await order("simulator");
    await transition(t, o.id, "cancelled", "other");
    expect(await notes(o.id)).toEqual([]);
  });

  it("delivery statuses move forward only", async () => {
    const { t, o } = await order("whatsapp");
    await transition(t, o.id, "cancelled", "other");
    await pool.query("update public.notifications set status = 'sent', wa_message_id = 'wamid.T1' where order_id = $1", [o.id]);
    const set = (s: string) => asService((c) => c.query("select public.record_notification_status('wamid.T1', $1)", [s]));
    await set("read");
    await set("delivered");
    expect((await notes(o.id))[0].status).toBe("read");
    await set("failed");
    expect((await notes(o.id))[0].status).toBe("failed");
  });
});

describe("WhatsApp data access", () => {
  it("owners see their number but never the token; staff and other tenants see nothing", async () => {
    const t = await createTenant();
    await pool.query("insert into public.whatsapp_accounts (tenant_id, phone_number_id, access_token_cipher) values ($1, $2, 'v1.secret')", [t, String(Date.now())]);
    const owner = await createUser();
    const staff = await createUser();
    await addMember(t, owner, "owner");
    await addMember(t, staff, "staff");
    const other = await createTenant();
    const outsider = await createUser();
    await addMember(other, outsider, "owner");

    const read = (u: string) => asUser(u, async (c) => (await c.query("select phone_number_id from public.whatsapp_accounts where tenant_id = $1", [t])).rows.length);
    expect(await read(owner)).toBe(1);
    expect(await read(staff)).toBe(0);
    expect(await read(outsider)).toBe(0);
    await expect(asUser(owner, (c) => c.query("select access_token_cipher from public.whatsapp_accounts"))).rejects.toThrow(/permission denied/);
    await expect(asUser(owner, (c) => c.query("update public.whatsapp_accounts set status = 'production' where tenant_id = $1", [t]))).rejects.toThrow(/permission denied/);
  });

  it("a Meta message id is stored once", async () => {
    const t = await createTenant();
    const ins = () => pool.query(
      "insert into public.whatsapp_inbound (tenant_id, wa_message_id, from_phone, message_type, payload) values ($1, 'wamid.DUP', '+919800000001', 'text', '{}') on conflict (wa_message_id) do nothing returning id",
      [t],
    );
    expect((await ins()).rowCount).toBe(1);
    expect((await ins()).rowCount).toBe(0);
  });
});
