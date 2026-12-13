import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCatalog } from "@/lib/catalog";
import { friendlyOrderError } from "@/lib/orders";
import { storeProof } from "@/lib/payments/proof-store";
import { accountForTenant, credentialsFor } from "./account";
import { downloadMedia, sendMessage, WhatsAppNotConfigured } from "./cloud-api";
import { emptySession, handle, type BotDeps, type Session } from "./bot";
import type { InMessage, OutMessage } from "./types";

/** Where replies go: the Cloud API in production, a transcript in the dev sandbox. */
export type Transport = { send(to: string, message: OutMessage): Promise<string | null> };

export type InboundContext = {
  tenantId: string;
  phone: string;
  profileName: string | null;
  message: InMessage;
  /** 'whatsapp' for real webhooks; the dev sandbox uses 'simulator'. */
  source: "whatsapp" | "simulator";
  transport?: Transport;
  /** Sandbox only: screenshots arrive as bytes instead of a Meta media id. */
  mediaBytes?: (mediaId: string) => Promise<Uint8Array | null>;
};

async function loadBusiness(db: SupabaseClient, tenantId: string) {
  const [{ data: tenant }, { data: settings }] = await Promise.all([
    db.from("tenants").select("name, status").eq("id", tenantId).single(),
    db.from("tenant_settings").select("timezone, pickup_enabled, delivery_enabled, delivery_fee_paise, upi_id, upi_payee_name").eq("tenant_id", tenantId).single(),
  ]);
  return {
    name: tenant?.name ?? "the business",
    live: tenant?.status === "active",
    timezone: settings?.timezone ?? "Asia/Kolkata",
    pickup: Boolean(settings?.pickup_enabled),
    delivery: Boolean(settings?.delivery_enabled),
    deliveryFeePaise: settings?.delivery_fee_paise ?? 0,
    upiId: settings?.upi_id ?? null,
    payeeName: settings?.upi_payee_name ?? tenant?.name ?? "",
  };
}

/**
 * Run one customer message through the bot: load the conversation, apply
 * it, save the new state, then send the replies. State is saved before
 * sending, so a failed send never repeats an order step on retry.
 */
export async function runConversation(db: SupabaseClient, ctx: InboundContext): Promise<{ replies: OutMessage[]; handoff: boolean }> {
  const { tenantId, phone } = ctx;
  const business = await loadBusiness(db, tenantId);
  const account = await accountForTenant(db, tenantId);
  const creds = credentialsFor(account);

  const { data: row } = await db.from("whatsapp_sessions").select("state, handoff").eq("tenant_id", tenantId).eq("phone", phone).maybeSingle();
  const session: Session = { ...emptySession(), ...((row?.state as Session | undefined) ?? {}) };
  const text = ctx.message.kind === "text" ? ctx.message.text.trim().toLowerCase() : "";
  const resumes = text === "menu" || (ctx.message.kind === "reply" && ctx.message.id === "menu");

  // Human handoff: the bot stays quiet until the customer sends MENU or the owner resumes it.
  if (row?.handoff && !resumes) {
    await db.from("whatsapp_sessions").update({ last_inbound_at: new Date().toISOString() }).eq("tenant_id", tenantId).eq("phone", phone);
    return { replies: [], handoff: true };
  }

  let catalogCache: Awaited<ReturnType<typeof loadCatalog>> | null = null;
  const deps: BotDeps = {
    business,
    catalog: async () => (catalogCache ??= await loadCatalog(db, tenantId, business.timezone)),
    newKey: () => `wa_${randomUUID()}`,
    knownName: async () => {
      const { data } = await db.from("customers").select("name").eq("tenant_id", tenantId).eq("phone", phone).maybeSingle();
      return data?.name ?? null;
    },
    recentOrders: async () => {
      const { data } = await db.from("orders").select("order_number, status, total_paise").eq("tenant_id", tenantId).eq("customer_phone", phone).order("created_at", { ascending: false }).limit(3);
      return data ?? [];
    },
    placeOrder: async (a) => {
      const { data, error } = await db.rpc("place_order", {
        p_tenant: tenantId,
        p_idempotency_key: a.key,
        p_customer: { phone, name: a.name },
        p_items: a.items,
        p_method: a.method,
        p_slot_id: a.slotId,
        p_address: a.address,
        p_notes: null,
        p_source: ctx.source,
      });
      if (error) return { ok: false, message: friendlyOrderError(error.message) };
      catalogCache = null;
      return { ok: true, order: data };
    },
    submitPayment: async (orderId, utr, proofPath) => {
      const { data, error } = await db.rpc("submit_payment", { p_tenant: tenantId, p_order_id: orderId, p_utr: utr, p_screenshot_path: proofPath });
      if (error) return { ok: false, message: friendlyOrderError(error.message) };
      return { ok: true, duplicate: Boolean(data?.duplicate_of_order_id) };
    },
    storeScreenshot: async (orderId, mediaId) => {
      let bytes: Uint8Array | null = null;
      try {
        if (ctx.mediaBytes) bytes = await ctx.mediaBytes(mediaId);
        else if (creds) bytes = (await downloadMedia(creds, mediaId)).bytes;
      } catch (e) {
        console.error("media download failed", e instanceof Error ? e.message : e);
      }
      if (!bytes) return { ok: false, message: "Sorry, we couldn't read that image. Please send your 12-digit UTR instead." };
      return storeProof(db, tenantId, orderId, bytes);
    },
  };

  const out = await handle(deps, session, ctx.message, ctx.profileName);
  const now = new Date().toISOString();
  await db.from("whatsapp_sessions").upsert({
    tenant_id: tenantId,
    phone,
    state: out.session,
    last_inbound_at: now,
    handoff: Boolean(out.handoff),
    handoff_at: out.handoff ? now : null,
  });

  // Messaging the business is consent to service messages about orders (BRD Module L).
  const consent = out.consent === "opt_out"
    ? { service_opted_out_at: now }
    : { service_opted_in_at: now, service_opted_out_at: null };
  await db.from("customers").update(consent).eq("tenant_id", tenantId).eq("phone", phone);

  const transport: Transport = ctx.transport ?? {
    send: async (to, m) => {
      if (!creds) throw new WhatsAppNotConfigured();
      return sendMessage(creds, to, m);
    },
  };
  for (const reply of out.replies) {
    try {
      await transport.send(phone, reply);
    } catch (e) {
      console.error("whatsapp reply failed", { tenantId, error: e instanceof Error ? e.message : String(e) });
      break;
    }
  }
  return { replies: out.replies, handoff: Boolean(out.handoff) };
}

/** Job handler body for one stored webhook message. Idempotent on the inbound row's status. */
export async function processInbound(db: SupabaseClient, inboundId: number) {
  const { data: ev } = await db.from("whatsapp_inbound").select("*").eq("id", inboundId).maybeSingle();
  if (!ev || ev.status !== "received") return;
  // Claim it first, so a retried job can't run the same message twice.
  const { data: claimed } = await db
    .from("whatsapp_inbound")
    .update({ status: "processed", processed_at: new Date().toISOString() })
    .eq("id", inboundId)
    .eq("status", "received")
    .select("id");
  if (!claimed?.length) return;
  try {
    const payload = ev.payload as { message: InMessage; profileName: string | null };
    await runConversation(db, { tenantId: ev.tenant_id, phone: ev.from_phone, profileName: payload.profileName, message: payload.message, source: "whatsapp" });
  } catch (e) {
    await db.from("whatsapp_inbound").update({ status: "failed", error: e instanceof Error ? e.message.slice(0, 500) : "error" }).eq("id", inboundId);
    throw e;
  }
}
