import type { SupabaseClient } from "@supabase/supabase-js";
import { formatPaise } from "@/lib/money";
import { accountForTenant, credentialsFor } from "@/lib/whatsapp/account";
import { sendTemplate } from "@/lib/whatsapp/cloud-api";
import { reportSummary, type ReportSummary } from "./summary";

type Delivery = Record<string, { status: "sent" | "skipped" | "failed"; detail?: string }>;

/** Plain-text nightly summary (email body and dashboard preview). */
export function summaryText(business: string, date: string, r: ReportSummary): string {
  const lines = [
    `${business}: summary for ${date}`,
    "",
    `Orders: ${r.orders_total} (${r.orders_confirmed} confirmed)`,
    `Confirmed sales: ${formatPaise(r.sales_paise)}`,
    `Awaiting payment: ${r.pending_count} (${formatPaise(r.pending_paise)}), not counted as sales`,
    `Cancelled: ${r.cancelled} · Expired: ${r.expired}`,
    "",
    "Items sold:",
    ...(r.products.length ? r.products.map((p) => `  ${p.qty} × ${p.name}`) : ["  none"]),
    "",
    "Batches (left of capacity):",
    ...(r.batches.length ? r.batches.map((b) => `  ${b.product}: ${b.capacity - b.reserved - b.committed} of ${b.capacity}`) : ["  none"]),
  ];
  if (r.upcoming_slots.length) {
    const t = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: r.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
    lines.push("", "Tomorrow's schedule:", ...r.upcoming_slots.map((s) => `  ${t(s.starts_at)} ${s.method}: ${s.confirmed} confirmed${s.held ? `, ${s.held} awaiting payment` : ""}`));
  }
  return lines.join("\n");
}

/** Email via Resend's HTTP API when RESEND_API_KEY and SUMMARY_FROM_EMAIL are set; skipped otherwise. */
async function email(to: string | null, subject: string, text: string): Promise<Delivery[string]> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.SUMMARY_FROM_EMAIL;
  if (!key || !from) return { status: "skipped", detail: "Email isn't configured (RESEND_API_KEY, SUMMARY_FROM_EMAIL)" };
  if (!to) return { status: "skipped", detail: "No contact email for this business" };
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, text }),
    signal: AbortSignal.timeout(15_000),
  });
  return res.ok ? { status: "sent" } : { status: "failed", detail: `Email API ${res.status}` };
}

/**
 * Job body for report.nightly: compute the day's summary from stored
 * records, save it (the dashboard reads it), then deliver it by email and
 * the business's approved WhatsApp template where configured. Re-running
 * overwrites the same day's row, so it is idempotent.
 */
export async function runNightlySummary(db: SupabaseClient, tenantId: string, date: string) {
  const report = await reportSummary(db, tenantId, date, date);
  const [{ data: tenant }, { data: settings }] = await Promise.all([
    db.from("tenants").select("name").eq("id", tenantId).single(),
    db.from("tenant_settings").select("contact_email, contact_phone").eq("tenant_id", tenantId).single(),
  ]);
  const name = tenant?.name ?? "Your business";
  const delivery: Delivery = { dashboard: { status: "sent" } };

  try {
    delivery.email = await email(settings?.contact_email ?? null, `${name}: daily summary ${date}`, summaryText(name, date, report));
  } catch (e) {
    delivery.email = { status: "failed", detail: e instanceof Error ? e.message : String(e) };
  }

  const account = await accountForTenant(db, tenantId);
  const creds = credentialsFor(account);
  const { data: wa } = await db.from("whatsapp_accounts").select("summary_template, template_language").eq("tenant_id", tenantId).maybeSingle();
  const phone = settings?.contact_phone?.replace(/[^\d+]/g, "") ?? "";
  if (!creds || !wa?.summary_template) {
    delivery.whatsapp = { status: "skipped", detail: "Needs a connected number and an approved summary template" };
  } else if (!/^\+[1-9]\d{9,14}$/.test(phone)) {
    delivery.whatsapp = { status: "skipped", detail: "No WhatsApp contact number for the owner" };
  } else {
    try {
      // Template body expected: "{{1}} summary: {{2}} orders, {{3}} confirmed sales, {{4}} awaiting payment."
      await sendTemplate(creds, phone, wa.summary_template, wa.template_language ?? "en", [
        date, String(report.orders_total), formatPaise(report.sales_paise), String(report.pending_count),
      ]);
      delivery.whatsapp = { status: "sent" };
    } catch (e) {
      delivery.whatsapp = { status: "failed", detail: e instanceof Error ? e.message.slice(0, 200) : String(e) };
    }
  }

  const { error } = await db.from("daily_summaries").upsert({ tenant_id: tenantId, summary_date: date, data: report, generated_at: new Date().toISOString(), delivery });
  if (error) throw new Error(error.message);
}
