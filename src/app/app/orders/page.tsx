import Link from "next/link";
import { Inbox, Search } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InitialsAvatar } from "@/components/app/avatar";
import { OrderStatusBadge } from "@/components/app/order-status-badge";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getTenantTimezone } from "@/lib/tenant-settings";
import { formatDateTime, formatTime } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { OPEN_STATUSES, ORDER_STATUSES, ORDER_STATUS_LABEL } from "@/lib/orders";
import { cn } from "@/lib/utils";

export const metadata = { title: "Orders" };

const PAGE_SIZE = 25;
const FILTERS = [
  { key: "open", label: "Open" },
  { key: "payment_pending", label: "Awaiting payment" },
  { key: "payment_review", label: "Payment review" },
  { key: "confirmed", label: "Confirmed" },
  { key: "all", label: "All" },
] as const;

export default async function OrdersPage({ searchParams }: PageProps<"/app/orders">) {
  const ctx = await requireTenant("orders.view");
  const tz = await getTenantTimezone(ctx.tenant.tenantId);
  const sp = await searchParams;
  const filter = typeof sp.status === "string" ? sp.status : "open";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const page = Math.max(1, Number(sp.page) || 1);

  const supabase = await createClient();
  let query = supabase
    .from("orders")
    .select("id, order_number, customer_name, customer_phone, status, payment_status, fulfilment_method, slot_starts_at, total_paise, created_at", { count: "exact" })
    .eq("tenant_id", ctx.tenant.tenantId)
    .order("created_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

  if (filter === "open") query = query.in("status", OPEN_STATUSES);
  else if ((ORDER_STATUSES as readonly string[]).includes(filter)) query = query.eq("status", filter);

  if (q) {
    const digits = q.replace(/\D/g, "");
    if (/^#?\d{1,7}$/.test(q)) query = query.eq("order_number", Number(digits));
    else {
      // Strip characters that have meaning in PostgREST filter syntax.
      const safe = q.replace(/[%,()*\\."']/g, " ").trim();
      query = query.or(`customer_name.ilike.%${safe}%,customer_phone.ilike.%${digits || safe}%`);
    }
  }

  const { data: orders, count } = await query;
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  const href = (p: Record<string, string | number>) =>
    `/app/orders?${new URLSearchParams({ status: filter, ...(q ? { q } : {}), ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])) })}`;

  return (
    <>
      <PageHeader title="Orders" description={`${count ?? 0} ${filter === "all" ? "total" : FILTERS.find((f) => f.key === filter)?.label.toLowerCase() ?? ORDER_STATUS_LABEL[filter as keyof typeof ORDER_STATUS_LABEL]?.toLowerCase() ?? ""}`} />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <nav className="flex flex-wrap gap-1 rounded-xl border border-border bg-white/[0.025] p-1" aria-label="Filter orders">
          {FILTERS.map((f) => (
            <Link
              key={f.key}
              href={`/app/orders?status=${f.key}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
              aria-current={filter === f.key ? "page" : undefined}
              className={cn("rounded-lg px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground", filter === f.key && "bg-accent text-foreground shadow-[inset_0_1px_0_0_oklch(1_0_0/0.06),0_1px_2px_0_oklch(0_0_0/0.4)]")}
            >
              {f.label}
            </Link>
          ))}
        </nav>
        <form className="flex gap-2">
          <input type="hidden" name="status" value={filter} />
          <label htmlFor="q" className="sr-only">Search orders</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="q" name="q" defaultValue={q} placeholder="Order #, name or phone" className="w-64 pl-9" />
          </div>
          <Button variant="outline" type="submit">Search</Button>
        </form>
      </div>
      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="px-5 py-3">Order</th>
                <th className="font-medium">Customer</th>
                <th className="font-medium">Slot</th>
                <th className="font-medium">Status</th>
                <th className="pr-5 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {(orders ?? []).map((o) => (
                <tr key={o.id} className="border-t border-border">
                  <td className="px-5 py-3">
                    <Link href={`/app/orders/${o.id}`} className="font-mono text-[0.8125rem] font-medium tabular-nums hover:underline underline-offset-4">#{o.order_number}</Link>
                    <p className="text-xs text-muted-foreground">{formatDateTime(o.created_at, tz)}</p>
                  </td>
                  <td className="py-3">
                    <div className="flex items-center gap-3">
                      <InitialsAvatar label={o.customer_name ?? o.customer_phone} />
                      <div className="min-w-0">
                        <p className="truncate">{o.customer_name ?? "—"}</p>
                        <p className="text-xs tabular-nums text-muted-foreground">{o.customer_phone}</p>
                      </div>
                    </div>
                  </td>
                  <td className="py-3"><span className="capitalize">{o.fulfilment_method}</span><p className="text-xs text-muted-foreground">{formatTime(o.slot_starts_at, tz)}</p></td>
                  <td><OrderStatusBadge status={o.status} /></td>
                  <td className="pr-5 text-right font-medium tabular-nums">{formatPaise(o.total_paise)}</td>
                </tr>
              ))}
              {!orders?.length ? (
                <tr>
                  <td colSpan={5} className="px-5 py-16 text-center">
                    <span className="mx-auto grid size-11 place-items-center rounded-2xl border border-border bg-white/[0.04] text-muted-foreground"><Inbox className="size-5" aria-hidden /></span>
                    <p className="mt-3 font-medium">No orders here yet</p>
                    <p className="mt-1 text-sm text-muted-foreground">New WhatsApp orders will show up in this list.</p>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {pages > 1 ? (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          {page > 1 ? <Button asChild variant="outline" size="sm"><Link href={href({ page: page - 1 })}>Previous</Link></Button> : null}
          <span className="text-muted-foreground">Page {page} of {pages}</span>
          {page < pages ? <Button asChild variant="outline" size="sm"><Link href={href({ page: page + 1 })}>Next</Link></Button> : null}
        </div>
      ) : null}
    </>
  );
}
