import type { SupabaseClient } from "@supabase/supabase-js";

export type TenantUsage = {
  tenant_id: string;
  orders: number;
  confirmed_orders: number;
  confirmed_sales_paise: number;
  new_customers: number;
  inbound_messages: number;
  notifications_sent: number;
  notifications_failed: number;
  active_members: number;
};

export type PlatformHealth = {
  checked_at: string;
  jobs_queued: number;
  jobs_due: number;
  jobs_running: number;
  jobs_failed: number;
  jobs_dead_24h: number;
  oldest_due_seconds: number;
  stuck_running: number;
  last_job_completed_at: string | null;
  notifications_failed_24h: number;
  inbound_failed_24h: number;
};

/** Service-role client only, after a platform-admin check. */
export async function platformUsage(db: SupabaseClient, from: string, to: string): Promise<TenantUsage[]> {
  const { data, error } = await db.rpc("platform_usage", { p_from: from, p_to: to });
  if (error) throw error;
  return (data ?? []).map((r: Record<string, unknown>) => ({
    tenant_id: String(r.tenant_id),
    orders: Number(r.orders),
    confirmed_orders: Number(r.confirmed_orders),
    confirmed_sales_paise: Number(r.confirmed_sales_paise),
    new_customers: Number(r.new_customers),
    inbound_messages: Number(r.inbound_messages),
    notifications_sent: Number(r.notifications_sent),
    notifications_failed: Number(r.notifications_failed),
    active_members: Number(r.active_members),
  }));
}

export async function platformHealth(db: SupabaseClient): Promise<PlatformHealth> {
  const { data, error } = await db.rpc("platform_health");
  if (error) throw error;
  return data as PlatformHealth;
}

/** Worried when jobs wait more than 5 minutes, any are stuck, or jobs died today. */
export function healthProblems(h: PlatformHealth): string[] {
  const out: string[] = [];
  if (h.oldest_due_seconds > 300) out.push(`Jobs are waiting ${Math.round(h.oldest_due_seconds / 60)} min: is the worker or cron running?`);
  if (h.stuck_running > 0) out.push(`${h.stuck_running} job(s) stuck running for over 10 minutes.`);
  if (h.jobs_dead_24h > 0) out.push(`${h.jobs_dead_24h} job(s) gave up after all retries in the last 24 hours.`);
  if (h.notifications_failed_24h > 0) out.push(`${h.notifications_failed_24h} WhatsApp notification(s) failed in the last 24 hours.`);
  if (h.inbound_failed_24h > 0) out.push(`${h.inbound_failed_24h} incoming WhatsApp message(s) failed to process in the last 24 hours.`);
  return out;
}

/** Which deployment settings are present. Never returns the values. */
export function configStatus() {
  const set = (k: string) => Boolean(process.env[k]?.trim()) && !/^<.*>$/.test(process.env[k]!.trim());
  return [
    { key: "NEXT_PUBLIC_SUPABASE_URL", label: "Supabase URL", required: true },
    { key: "SUPABASE_SERVICE_ROLE_KEY", label: "Supabase service role key", required: true },
    { key: "NEXT_PUBLIC_APP_URL", label: "Public app URL", required: true },
    { key: "CRON_SECRET", label: "Cron secret (job runner)", required: true },
    { key: "WHATSAPP_VERIFY_TOKEN", label: "WhatsApp webhook verify token", required: true },
    { key: "WHATSAPP_APP_SECRET", label: "Meta app secret (webhook signatures)", required: true },
    { key: "WHATSAPP_TOKEN_KEY", label: "Token encryption key", required: true },
    { key: "WHATSAPP_ACCESS_TOKEN", label: "Platform WhatsApp token (fallback)", required: false },
    { key: "RESEND_API_KEY", label: "Resend API key (summary email)", required: false },
    { key: "SUMMARY_FROM_EMAIL", label: "Summary sender address", required: false },
    { key: "ERROR_WEBHOOK_URL", label: "Error alert webhook", required: false },
  ].map((c) => ({ ...c, set: set(c.key) }));
}
