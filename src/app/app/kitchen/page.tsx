import Link from "next/link";
import { ChefHat, CookingPot, PackageCheck, Truck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ActionForm, SubmitButton } from "@/components/app/action-form";
import { AutoRefresh } from "@/components/app/auto-refresh";
import { SegmentedNav } from "@/components/app/segmented-nav";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getTenantTimezone } from "@/lib/tenant-settings";
import { addDays, formatDate, formatTime, todayInTimezone, zonedToUtc } from "@/lib/dates";
import type { OrderStatus } from "@/lib/orders";
import { cn } from "@/lib/utils";
import { changeOrderStatus } from "../orders/actions";

export const metadata = { title: "Kitchen" };

const COLUMNS = [
  { status: "confirmed", title: "To prepare", icon: ChefHat },
  { status: "preparing", title: "Preparing", icon: CookingPot },
  { status: "ready", title: "Ready", icon: PackageCheck },
  { status: "dispatched", title: "Out for delivery", icon: Truck },
] as const satisfies { status: OrderStatus; title: string; icon: unknown }[];

const NEXT: Partial<Record<OrderStatus, { to: OrderStatus; label: string }[]>> = {
  confirmed: [{ to: "preparing", label: "Start preparing" }],
  preparing: [{ to: "ready", label: "Mark ready" }],
  dispatched: [{ to: "completed", label: "Delivered" }],
};

type Order = {
  id: string;
  order_number: number;
  customer_name: string | null;
  status: OrderStatus;
  fulfilment_method: "pickup" | "delivery";
  slot_starts_at: string;
  slot_ends_at: string;
  customer_notes: string | null;
  delivery_address: string | null;
};
type Item = { order_id: string; product_id: string; product_name: string; quantity: number; prep_instructions: string | null };

export default async function KitchenPage({ searchParams }: PageProps<"/app/kitchen">) {
  const ctx = await requireTenant("kitchen.operate");
  const tenantId = ctx.tenant.tenantId;
  const tz = await getTenantTimezone(tenantId);
  const today = todayInTimezone(tz);
  const sp = await searchParams;
  const day = sp.day === "tomorrow" ? addDays(today, 1) : today;
  const from = zonedToUtc(day, "00:00", tz).toISOString();
  const to = zonedToUtc(addDays(day, 1), "00:00", tz).toISOString();

  const supabase = await createClient();
  const [{ data: orderRows }, { count: completed }] = await Promise.all([
    supabase
      .from("orders")
      .select("id, order_number, customer_name, status, fulfilment_method, slot_starts_at, slot_ends_at, customer_notes, delivery_address")
      .eq("tenant_id", tenantId)
      .in("status", COLUMNS.map((c) => c.status))
      .gte("slot_starts_at", from)
      .lt("slot_starts_at", to)
      .order("slot_starts_at")
      .order("order_number")
      .returns<Order[]>(),
    supabase.from("orders").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", "completed").gte("slot_starts_at", from).lt("slot_starts_at", to),
  ]);
  const orders = orderRows ?? [];
  const { data: itemRows } = orders.length
    ? await supabase.from("order_items").select("order_id, product_id, product_name, quantity, prep_instructions").eq("tenant_id", tenantId).in("order_id", orders.map((o) => o.id)).returns<Item[]>()
    : { data: [] as Item[] };
  const items = itemRows ?? [];
  const itemsByOrder = Map.groupBy(items, (i) => i.order_id);

  // What still has to be made, per slot: confirmed + preparing orders.
  const toMake = orders.filter((o) => o.status === "confirmed" || o.status === "preparing");
  const slotKeys = [...new Set(toMake.map((o) => o.slot_starts_at))].sort();
  const products = new Map<string, { name: string; perSlot: Map<string, number>; total: number }>();
  for (const o of toMake) {
    for (const i of itemsByOrder.get(o.id) ?? []) {
      const p = products.get(i.product_id) ?? { name: i.product_name, perSlot: new Map(), total: 0 };
      p.perSlot.set(o.slot_starts_at, (p.perSlot.get(o.slot_starts_at) ?? 0) + i.quantity);
      p.total += i.quantity;
      products.set(i.product_id, p);
    }
  }
  const prep = [...products.values()].sort((a, b) => b.total - a.total);
  const hasDelivery = orders.some((o) => o.fulfilment_method === "delivery");
  const columns = COLUMNS.filter((c) => c.status !== "dispatched" || hasDelivery);

  return (
    <>
      <AutoRefresh seconds={15} />
      <PageHeader
        title="Kitchen"
        description={`${formatDate(day)} · ${orders.length} active · ${completed ?? 0} completed`}
        actions={
          <SegmentedNav
            label="Day"
            active={day === today ? "today" : "tomorrow"}
            items={[
              { key: "today", label: "Today", href: "/app/kitchen" },
              { key: "tomorrow", label: "Tomorrow", href: "/app/kitchen?day=tomorrow" },
            ]}
          />
        }
      />

      <Card className="mb-6">
        <CardHeader><CardTitle>To make</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto p-0">
          {prep.length ? (
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="px-5 py-2 font-medium">Item</th>
                  {slotKeys.map((s) => <th key={s} className="px-3 py-2 text-right font-medium tabular-nums">{formatTime(s, tz)}</th>)}
                  <th className="px-5 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {prep.map((p) => (
                  <tr key={p.name} className="border-t border-border">
                    <td className="px-5 py-2.5 font-medium">{p.name}</td>
                    {slotKeys.map((s) => <td key={s} className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{p.perSlot.get(s) ?? "–"}</td>)}
                    <td className="px-5 py-2.5 text-right text-base font-semibold tabular-nums">{p.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="px-5 pb-5 text-sm text-muted-foreground">Nothing left to make for {day === today ? "today" : "tomorrow"}. Orders appear here once their payment is approved.</p>
          )}
        </CardContent>
      </Card>

      <div className={cn("grid gap-4", columns.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
        {columns.map((col) => {
          const list = orders.filter((o) => o.status === col.status);
          const Icon = col.icon;
          return (
            <section key={col.status} aria-labelledby={`col-${col.status}`} className="flex flex-col gap-3 rounded-2xl border border-border bg-tint/[0.02] p-3">
              <h2 id={`col-${col.status}`} className="flex items-center justify-between px-1 text-sm font-medium">
                <span className="flex items-center gap-2"><Icon className="size-4 text-muted-foreground" aria-hidden />{col.title}</span>
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">{list.length}</span>
              </h2>
              {list.map((o) => {
                const actions = o.status === "ready"
                  ? o.fulfilment_method === "delivery"
                    ? [{ to: "dispatched" as const, label: "Out for delivery" }]
                    : [{ to: "completed" as const, label: "Picked up" }]
                  : NEXT[o.status] ?? [];
                return (
                  <Card key={o.id} className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Link href={`/app/orders/${o.id}`} className="font-mono text-sm font-semibold hover:underline underline-offset-4">#{o.order_number}</Link>
                        <p className="text-xs text-muted-foreground">{o.customer_name ?? "—"}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-medium tabular-nums">{formatTime(o.slot_starts_at, tz)}</p>
                        <Badge variant="secondary" className="capitalize">{o.fulfilment_method}</Badge>
                      </div>
                    </div>
                    <ul className="mt-3 flex flex-col gap-1 text-sm">
                      {(itemsByOrder.get(o.id) ?? []).map((i) => (
                        <li key={i.product_id}>
                          <span className="font-semibold tabular-nums">{i.quantity}×</span> {i.product_name}
                          {i.prep_instructions ? <p className="text-xs text-muted-foreground">{i.prep_instructions}</p> : null}
                        </li>
                      ))}
                    </ul>
                    {o.customer_notes ? <p className="mt-2 rounded-md bg-warning/10 px-2 py-1 text-xs text-warning">Note: {o.customer_notes}</p> : null}
                    {o.status === "ready" || o.status === "dispatched" ? (o.delivery_address ? <p className="mt-2 text-xs text-muted-foreground">{o.delivery_address}</p> : null) : null}
                    {actions.map((a) => (
                      <ActionForm key={a.to} action={changeOrderStatus} className="mt-3 gap-2">
                        <input type="hidden" name="order_id" value={o.id} />
                        <input type="hidden" name="to" value={a.to} />
                        <SubmitButton className="w-full" pendingText="Updating…">{a.label}</SubmitButton>
                      </ActionForm>
                    ))}
                  </Card>
                );
              })}
              {!list.length ? <p className="px-1 py-6 text-center text-xs text-muted-foreground">No orders</p> : null}
            </section>
          );
        })}
      </div>
    </>
  );
}
