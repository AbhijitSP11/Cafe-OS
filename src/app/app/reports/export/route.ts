import { NextResponse, type NextRequest } from "next/server";
import { authorizeTenant } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTenantTimezone } from "@/lib/tenant-settings";
import { todayInTimezone, zonedToUtc, addDays } from "@/lib/dates";
import { resolveRange } from "@/lib/reports/range";

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  // Quote, and neutralise spreadsheet formulas in user-provided text.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** CSV of the business's orders in a report range (reports.view). */
export async function GET(request: NextRequest) {
  let ctx;
  try {
    ctx = await authorizeTenant("reports.view");
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const tenantId = ctx.tenant.tenantId;
  const tz = await getTenantTimezone(tenantId);
  const range = resolveRange(request.nextUrl.searchParams.get("range") ?? undefined, todayInTimezone(tz));
  const from = zonedToUtc(range.from, "00:00", tz).toISOString();
  const to = zonedToUtc(addDays(range.to, 1), "00:00", tz).toISOString();

  const { data, error } = await createAdminClient()
    .from("orders")
    .select("order_number, created_at, status, payment_status, customer_name, customer_phone, fulfilment_method, slot_starts_at, subtotal_paise, delivery_fee_paise, total_paise, source")
    .eq("tenant_id", tenantId)
    .gte("created_at", from)
    .lt("created_at", to)
    .order("created_at")
    .limit(10000);
  if (error) return NextResponse.json({ error: "export failed" }, { status: 500 });

  const header = ["order", "created_at", "status", "payment_status", "customer_name", "customer_phone", "fulfilment", "slot_starts_at", "subtotal_inr", "delivery_fee_inr", "total_inr", "source"];
  const rows = (data ?? []).map((o) =>
    [o.order_number, o.created_at, o.status, o.payment_status, o.customer_name, o.customer_phone, o.fulfilment_method, o.slot_starts_at,
      (o.subtotal_paise / 100).toFixed(2), (o.delivery_fee_paise / 100).toFixed(2), (o.total_paise / 100).toFixed(2), o.source].map(cell).join(","),
  );
  return new NextResponse([header.join(","), ...rows].join("\r\n") + "\r\n", {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="orders-${range.from}-to-${range.to}.csv"`,
      "cache-control": "no-store",
    },
  });
}
