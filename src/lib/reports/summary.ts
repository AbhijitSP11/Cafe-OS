import type { SupabaseClient } from "@supabase/supabase-js";

/** Shape returned by public.report_summary. Money in paise. */
export type ReportSummary = {
  from: string;
  to: string;
  timezone: string;
  orders_total: number;
  orders_confirmed: number;
  sales_paise: number;
  avg_order_paise: number;
  pending_count: number;
  pending_paise: number;
  completed: number;
  cancelled: number;
  expired: number;
  fulfilment: { pickup: number; delivery: number };
  daily: { date: string; orders: number; confirmed: number; sales_paise: number }[];
  products: { product_id: string; name: string; qty: number; sales_paise: number }[];
  batches: { date: string; product: string; capacity: number; reserved: number; committed: number; status: string }[];
  upcoming_slots: { method: "pickup" | "delivery"; starts_at: string; ends_at: string; capacity: number; confirmed: number; held: number }[];
};

export async function reportSummary(db: SupabaseClient, tenantId: string, from: string, to: string): Promise<ReportSummary> {
  const { data, error } = await db.rpc("report_summary", { p_tenant: tenantId, p_from: from, p_to: to });
  if (error) throw new Error(error.message);
  return data as ReportSummary;
}
