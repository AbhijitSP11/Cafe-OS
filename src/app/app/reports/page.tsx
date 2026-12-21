import Link from "next/link";
import { CircleCheck, Clock3, Download, IndianRupee, Receipt, ShoppingBag, TriangleAlert } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StatCard } from "@/components/app/stat-card";
import { SegmentedNav } from "@/components/app/segmented-nav";
import { PageHeader } from "@/components/app/shell";
import { DailySalesChart } from "@/components/reports/daily-sales-chart";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTenantTimezone } from "@/lib/tenant-settings";
import { formatDate, formatDateTime, todayInTimezone } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { reportSummary } from "@/lib/reports/summary";
import { summaryText } from "@/lib/reports/nightly";
import { resolveRange, RANGES } from "@/lib/reports/range";

export const metadata = { title: "Reports" };

export default async function ReportsPage({ searchParams }: PageProps<"/app/reports">) {
  const ctx = await requireTenant("reports.view");
  const tenantId = ctx.tenant.tenantId;
  const tz = await getTenantTimezone(tenantId);
  const sp = await searchParams;
  const today = todayInTimezone(tz);
  const range = resolveRange(typeof sp.range === "string" ? sp.range : undefined, today);

  // Permission checked above; the report function runs with the service role.
  const r = await reportSummary(createAdminClient(), tenantId, range.from, range.to);
  const { data: summaries } = await (await createClient())
    .from("daily_summaries")
    .select("summary_date, data, generated_at, delivery")
    .eq("tenant_id", tenantId)
    .order("summary_date", { ascending: false })
    .limit(7);

  const valueOrders = r.fulfilment.pickup + r.fulfilment.delivery;
  const pct = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);
  const topSales = Math.max(...r.products.map((p) => p.sales_paise), 1);

  return (
    <>
      <PageHeader
        title="Reports"
        description={`${range.label} · ${range.from === range.to ? formatDate(range.from) : `${formatDate(range.from)} – ${formatDate(range.to)}`}. Sales count only orders whose payment you approved.`}
        actions={
          <Button asChild variant="outline" size="sm">
            <a href={`/app/reports/export?range=${range.key}`} download><Download /> Export orders (CSV)</a>
          </Button>
        }
      />
      <div className="mb-4">
        <SegmentedNav label="Date range" active={range.key} items={RANGES.map((x) => ({ key: x.key, label: x.label, href: `/app/reports?range=${x.key}` }))} />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard label="Confirmed sales" icon={IndianRupee} tone="emerald" value={formatPaise(r.sales_paise)} hint={`${r.orders_confirmed} paid orders`} />
        <StatCard label="Orders" icon={Receipt} tone="indigo" value={String(r.orders_total)} hint={`${r.completed} completed · ${r.cancelled} cancelled · ${r.expired} expired`} href={`/app/orders?status=all`} />
        <StatCard label="Average order" icon={ShoppingBag} tone="violet" value={formatPaise(Math.round(r.avg_order_paise / 100) * 100)} hint="Across paid orders" />
        <StatCard label="Awaiting payment" icon={Clock3} tone="sky" value={String(r.pending_count)} hint={`${formatPaise(r.pending_paise)} not counted as sales`} href="/app/payments" />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.6fr_1fr] *:min-w-0">
        <Card>
          <CardHeader>
            <CardTitle>Confirmed sales by day</CardTitle>
            <CardDescription>Hover a day for its orders.</CardDescription>
          </CardHeader>
          <CardContent>
            <DailySalesChart days={r.daily} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Pickup and delivery</CardTitle><CardDescription>Paid orders by fulfilment method.</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            {(["pickup", "delivery"] as const).map((m) => (
              <div key={m}>
                <div className="flex justify-between"><span className="capitalize">{m}</span><span className="tabular-nums text-muted-foreground">{r.fulfilment[m]} · {pct(r.fulfilment[m], valueOrders)}%</span></div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-foreground/70" style={{ width: `${pct(r.fulfilment[m], valueOrders)}%` }} /></div>
              </div>
            ))}
            {!valueOrders ? <p className="text-muted-foreground">No paid orders in this range yet.</p> : null}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2 *:min-w-0">
        <Card>
          <CardHeader><CardTitle>Product performance</CardTitle><CardDescription>Paid orders only.</CardDescription></CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground"><tr><th className="px-5 py-2 font-medium">Item</th><th className="py-2 text-right font-medium">Sold</th><th className="px-5 py-2 text-right font-medium">Sales</th></tr></thead>
              <tbody>
                {r.products.map((p) => (
                  <tr key={p.product_id} className="border-t border-border">
                    <td className="px-5 py-2.5">
                      {p.name}
                      <div className="mt-1 h-1 max-w-48 overflow-hidden rounded-full bg-muted" aria-hidden><div className="h-full rounded-full bg-brand" style={{ width: `${(p.sales_paise / topSales) * 100}%` }} /></div>
                    </td>
                    <td className="py-2.5 text-right tabular-nums">{p.qty}</td>
                    <td className="px-5 py-2.5 text-right font-medium tabular-nums">{formatPaise(p.sales_paise)}</td>
                  </tr>
                ))}
                {!r.products.length ? <tr><td colSpan={3} className="px-5 py-8 text-center text-muted-foreground">No paid orders in this range.</td></tr> : null}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Batch utilization</CardTitle><CardDescription>Confirmed and held units against each batch&apos;s capacity.</CardDescription></CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground"><tr><th className="px-5 py-2 font-medium">Batch</th><th className="py-2 font-medium">Used</th><th className="px-5 py-2 text-right font-medium">Left</th></tr></thead>
              <tbody>
                {r.batches.map((b, i) => {
                  const used = pct(b.committed, b.capacity);
                  const held = pct(b.reserved, b.capacity);
                  return (
                    <tr key={i} className="border-t border-border">
                      <td className="px-5 py-2.5">{b.product}<p className="text-xs text-muted-foreground">{formatDate(b.date)}</p></td>
                      <td className="w-40 py-2.5">
                        <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${b.committed} confirmed and ${b.reserved} held of ${b.capacity}`}>
                          <div className="h-full rounded-full bg-brand" style={{ width: `${used}%` }} />
                          {held ? <div className="h-full rounded-full bg-brand/40" style={{ width: `${held}%` }} /> : null}
                        </div>
                        <p className="mt-1 text-xs tabular-nums text-muted-foreground">{used}% confirmed{held ? ` · ${held}% held` : ""}</p>
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums">{b.capacity - b.committed - b.reserved} / {b.capacity}</td>
                    </tr>
                  );
                })}
                {!r.batches.length ? <tr><td colSpan={3} className="px-5 py-8 text-center text-muted-foreground">No batches in this range.</td></tr> : null}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Nightly summaries</CardTitle>
          <CardDescription>Generated every day at 9 PM from your records, and emailed or sent on WhatsApp once those are set up.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {summaries?.length ? (
            <ul>
              {summaries.map((s) => {
                const d = s.data as typeof r;
                const delivery = s.delivery as Record<string, { status: string; detail?: string }>;
                return (
                  <li key={s.summary_date} className="border-t border-border px-5 py-3 first:border-t-0">
                    <details>
                      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
                        <span className="font-medium">{formatDate(s.summary_date)}</span>
                        <span className="flex flex-wrap items-center gap-3 text-sm tabular-nums text-muted-foreground">
                          {d.orders_total} orders · {formatPaise(d.sales_paise)}
                          {Object.entries(delivery).filter(([k]) => k !== "dashboard").map(([k, v]) => (
                            <Badge key={k} variant={v.status === "sent" ? "success" : v.status === "failed" ? "destructive" : "secondary"} title={v.detail} className="capitalize">{k}: {v.status}</Badge>
                          ))}
                        </span>
                      </summary>
                      <pre className="mt-3 whitespace-pre-wrap rounded-lg bg-tint/[0.03] p-3 font-sans text-sm">{summaryText(ctx.tenant.name, s.summary_date, d)}</pre>
                      <p className="mt-1 text-xs text-muted-foreground">Generated {formatDateTime(s.generated_at, tz)}</p>
                    </details>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="flex items-center gap-2 px-5 pb-5 text-sm text-muted-foreground"><CircleCheck className="size-4" aria-hidden />The first summary arrives tonight at 9 PM.</p>
          )}
        </CardContent>
      </Card>
      {r.pending_count ? (
        <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground"><TriangleAlert className="size-3.5" aria-hidden />{r.pending_count} order{r.pending_count === 1 ? " is" : "s are"} waiting on payment and not included in sales. <Link href="/app/payments" className="underline underline-offset-4">Review payments</Link></p>
      ) : null}
    </>
  );
}

