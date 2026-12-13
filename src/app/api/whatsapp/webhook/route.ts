import { NextResponse, after, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { accountForPhoneNumberId } from "@/lib/whatsapp/account";
import { processInbound } from "@/lib/whatsapp/inbound";
import { verifySignature } from "@/lib/whatsapp/signature";
import { parseWebhook } from "@/lib/whatsapp/webhook";

/**
 * Meta WhatsApp Cloud API webhook (BRD Module K).
 *
 * GET  answers Meta's verification handshake with WHATSAPP_VERIFY_TOKEN.
 * POST checks X-Hub-Signature-256 against WHATSAPP_APP_SECRET, routes each
 *      message to its tenant by phone_number_id, stores it once (Meta's
 *      message id is unique), queues it for the worker and answers 200 at
 *      once. Delivery statuses update the notification log.
 */
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const expected = process.env.WHATSAPP_VERIFY_TOKEN ?? "";
  const given = p.get("hub.verify_token") ?? "";
  const ok = p.get("hub.mode") === "subscribe" && expected.length > 0 && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!ok) return new NextResponse("forbidden", { status: 403 });
  return new NextResponse(p.get("hub.challenge") ?? "", { status: 200, headers: { "content-type": "text/plain" } });
}

export async function POST(request: NextRequest) {
  const secret = process.env.WHATSAPP_APP_SECRET ?? "";
  const raw = await request.text();
  if (!secret || !verifySignature(raw, request.headers.get("x-hub-signature-256"), secret)) {
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const db = createAdminClient();
  const { messages, statuses } = parseWebhook(body);
  const queued: number[] = [];

  for (const m of messages) {
    const account = await accountForPhoneNumberId(db, m.phoneNumberId);
    if (!account || account.status === "disabled") continue; // unknown number: not ours to answer
    const { data: row, error } = await db
      .from("whatsapp_inbound")
      .upsert(
        {
          tenant_id: account.tenant_id,
          wa_message_id: m.waMessageId,
          from_phone: m.from,
          message_type: m.type,
          payload: { message: m.message, profileName: m.profileName, raw: m.raw },
        },
        { onConflict: "wa_message_id", ignoreDuplicates: true },
      )
      .select("id")
      .maybeSingle();
    if (error) {
      console.error("whatsapp inbound store failed", error.message);
      return NextResponse.json({ error: "store failed" }, { status: 500 }); // Meta retries
    }
    if (!row) continue; // duplicate delivery
    await db.rpc("enqueue_job", {
      p_job_type: "whatsapp.inbound",
      p_payload: { inbound_id: row.id },
      p_tenant: account.tenant_id,
      p_dedupe_key: `whatsapp.inbound:${row.id}`,
    });
    queued.push(row.id);
  }

  for (const s of statuses) {
    await db.rpc("record_notification_status", { p_wa_message_id: s.waMessageId, p_status: s.status, p_error: s.error });
  }

  // Reply quickly without waiting for the worker's next poll. The job stays
  // queued as a fallback; processInbound claims each message only once.
  if (queued.length) {
    after(async () => {
      for (const id of queued) {
        await processInbound(db, id).catch((e) => console.error("inline inbound processing failed", e instanceof Error ? e.message : e));
      }
    });
  }
  return NextResponse.json({ ok: true });
}
