import type { SupabaseClient } from "@supabase/supabase-js";
import { reasonLabel } from "@/lib/orders";
import { formatPaise } from "@/lib/money";
import { accountForTenant, credentialsFor } from "./account";
import { sendMessage, sendTemplate, WhatsAppApiError } from "./cloud-api";
import type { OutMessage } from "./types";

const WINDOW_MS = 24 * 60 * 60 * 1000;

type OrderInfo = {
  order_number: number;
  total_paise: number;
  fulfilment_method: "pickup" | "delivery";
  slot_starts_at: string;
  slot_ends_at: string;
  cancel_reason: string | null;
};

/** Customer-facing text for an order update. Also the template's status parameter. */
export function notificationText(kind: string, o: OrderInfo, ctx: { business: string; timezone: string; note?: string | null }): { body: string; status: string } {
  const t = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: ctx.timezone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const slot = `${t(o.slot_starts_at)}`;
  const n = `#${o.order_number}`;
  switch (kind) {
    case "order_confirmed":
      return { status: "confirmed", body: `Payment received. Order ${n} (${formatPaise(o.total_paise)}) is *confirmed*. ${o.fulfilment_method === "delivery" ? `We'll deliver it around ${slot}.` : `Pickup from ${slot}.`}` };
    case "payment_rejected":
      return {
        status: "payment not verified",
        body: `We couldn't verify the payment for order ${n}${ctx.note ? ` (${reasonLabel(ctx.note)})` : ""}. Please reply with the correct 12-digit UTR, or send TALK to reach ${ctx.business}. Your items are still held for now.`,
      };
    case "order_preparing":
      return { status: "being prepared", body: `Order ${n} is being prepared now.` };
    case "order_ready":
      return { status: "ready", body: o.fulfilment_method === "delivery" ? `Order ${n} is ready and will be out for delivery soon.` : `Order ${n} is *ready for pickup*. See you at ${slot}!` };
    case "order_dispatched":
      return { status: "out for delivery", body: `Order ${n} is out for delivery.` };
    case "order_completed":
      return { status: "completed", body: `Thanks for ordering from ${ctx.business}! Order ${n} is complete. Send MENU any time to order again.` };
    case "order_cancelled":
      return {
        status: "cancelled",
        body: `Order ${n} has been cancelled${o.cancel_reason ? ` (${reasonLabel(o.cancel_reason)})` : ""}. If you already paid, ${ctx.business} will contact you about a refund.`,
      };
    case "order_expired":
      return { status: "expired", body: `Order ${n} expired because payment wasn't received in time, so the items were released. Send MENU to order again.` };
    default:
      return { status: kind.replace(/_/g, " "), body: `Update on order ${n}: ${kind.replace(/_/g, " ")}.` };
  }
}

/**
 * Send one queued notification. Respects opt-out and the 24-hour customer
 * service window: outside it, only the business's approved template may be
 * used. Retryable API errors are thrown so the job queue backs off and
 * retries; everything else is recorded on the row for the owner to see.
 */
export async function sendNotification(db: SupabaseClient, notificationId: string, send?: (to: string, m: OutMessage) => Promise<string>) {
  const { data: n } = await db.from("notifications").select("*").eq("id", notificationId).maybeSingle();
  if (!n || n.status !== "pending") return;
  const finish = (patch: Record<string, unknown>) =>
    db.from("notifications").update({ attempts: n.attempts + 1, status_at: new Date().toISOString(), ...patch }).eq("id", n.id);

  const [{ data: order }, { data: tenant }, { data: settings }, { data: customer }, { data: session }, { data: lastEvent }] = await Promise.all([
    db.from("orders").select("order_number, total_paise, fulfilment_method, slot_starts_at, slot_ends_at, cancel_reason").eq("id", n.order_id).maybeSingle(),
    db.from("tenants").select("name").eq("id", n.tenant_id).single(),
    db.from("tenant_settings").select("timezone").eq("tenant_id", n.tenant_id).single(),
    db.from("customers").select("service_opted_out_at").eq("tenant_id", n.tenant_id).eq("phone", n.phone).maybeSingle(),
    db.from("whatsapp_sessions").select("last_inbound_at").eq("tenant_id", n.tenant_id).eq("phone", n.phone).maybeSingle(),
    db.from("order_events").select("note").eq("order_id", n.order_id).order("id", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (!order) return finish({ status: "skipped", last_error: "Order no longer exists" });
  if (customer?.service_opted_out_at) return finish({ status: "skipped", last_error: "Customer opted out (STOP)" });

  const account = await accountForTenant(db, n.tenant_id);
  const creds = credentialsFor(account);
  if (!creds && !send) return finish({ status: "skipped", last_error: "WhatsApp is not connected for this business" });

  const text = notificationText(n.kind, order as OrderInfo, { business: tenant?.name ?? "", timezone: settings?.timezone ?? "Asia/Kolkata", note: lastEvent?.note });
  const inWindow = session?.last_inbound_at && Date.now() - new Date(session.last_inbound_at).getTime() < WINDOW_MS;

  try {
    let waId: string;
    if (inWindow) {
      waId = send ? await send(n.phone, { kind: "text", body: text.body }) : await sendMessage(creds!, n.phone, { kind: "text", body: text.body });
    } else if (account?.order_update_template && creds) {
      // Template body expected: "Your order {{1}} from {{2}} is {{3}}."
      waId = await sendTemplate(creds, n.phone, account.order_update_template, account.template_language, [`#${order.order_number}`, tenant?.name ?? "", text.status]);
    } else {
      return finish({ status: "skipped", last_error: "Outside the 24-hour window and no approved template is configured" });
    }
    return finish({ status: "sent", wa_message_id: waId, sent_at: new Date().toISOString(), last_error: null });
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 500) : String(e);
    if (e instanceof WhatsAppApiError && !e.retryable) return finish({ status: "failed", last_error: msg });
    await finish({ last_error: msg }); // stays pending; the job retries with backoff
    throw e;
  }
}
