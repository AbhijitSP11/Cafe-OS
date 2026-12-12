import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { NativeSelect } from "@/components/ui/input";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { OrderStatusBadge } from "@/components/app/order-status-badge";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getTenantTimezone } from "@/lib/tenant-settings";
import { formatDateTime, formatTime } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { CANCEL_REASONS, ORDER_STATUS_LABEL, ORDER_TRANSITIONS, TRANSITION_PERMISSION, type OrderStatus } from "@/lib/orders";
import { changeOrderStatus } from "../actions";

export const metadata = { title: "Order" };

const ACTION_LABEL: Partial<Record<OrderStatus, string>> = {
  preparing: "Start preparing",
  ready: "Mark ready",
  dispatched: "Mark dispatched",
  completed: "Mark completed",
};

export default async function OrderDetailPage({ params }: PageProps<"/app/orders/[id]">) {
  const ctx = await requireTenant("orders.view");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const tz = await getTenantTimezone(ctx.tenant.tenantId);
  const supabase = await createClient();
  const [{ data: order }, { data: items }, { data: events }] = await Promise.all([
    supabase.from("orders").select("*").eq("id", id).eq("tenant_id", ctx.tenant.tenantId).maybeSingle(),
    supabase.from("order_items").select("*").eq("order_id", id).eq("tenant_id", ctx.tenant.tenantId),
    supabase.from("order_events").select("id, from_status, to_status, actor_type, note, created_at").eq("order_id", id).eq("tenant_id", ctx.tenant.tenantId).order("id"),
  ]);
  if (!order) notFound();

  const status = order.status as OrderStatus;
  const next = ORDER_TRANSITIONS[status].filter((to) => {
    const perm = TRANSITION_PERMISSION[to];
    if (!perm || to === "cancelled" || !ctx.permissions.has(perm)) return false;
    return to !== "dispatched" || order.fulfilment_method === "delivery";
  });
  const canCancel = ORDER_TRANSITIONS[status].includes("cancelled") && ctx.permissions.has("orders.manage");

  return (
    <>
      <PageHeader
        title={`Order #${order.order_number}`}
        description={`Placed ${formatDateTime(order.created_at, tz)} via ${order.source}`}
        actions={<Link href="/app/orders" className="text-sm text-muted-foreground hover:underline">← All orders</Link>}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-2">
              <CardTitle>Items</CardTitle>
              <OrderStatusBadge status={order.status} />
            </CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm">
                <tbody>
                  {(items ?? []).map((i) => (
                    <tr key={i.id} className="border-t border-border align-top">
                      <td className="px-5 py-3">
                        <p className="font-medium">{i.quantity} × {i.product_name}</p>
                        {i.prep_instructions ? <p className="text-xs text-muted-foreground">Prep: {i.prep_instructions}</p> : null}
                      </td>
                      <td className="py-3 text-muted-foreground tabular-nums">{formatPaise(i.unit_price_paise)} each</td>
                      <td className="py-3 pr-5 text-right tabular-nums">{formatPaise(i.line_total_paise)}</td>
                    </tr>
                  ))}
                  {order.delivery_fee_paise > 0 ? (
                    <tr className="border-t border-border"><td className="px-5 py-2 text-muted-foreground" colSpan={2}>Delivery fee</td><td className="py-2 pr-5 text-right tabular-nums">{formatPaise(order.delivery_fee_paise)}</td></tr>
                  ) : null}
                  <tr className="border-t border-border font-semibold"><td className="px-5 py-3" colSpan={2}>Total</td><td className="py-3 pr-5 text-right tabular-nums">{formatPaise(order.total_paise)}</td></tr>
                </tbody>
              </table>
              {order.customer_notes ? (
                <p className="border-t border-border px-5 py-3 text-sm"><span className="text-muted-foreground">Customer note:</span> {order.customer_notes}</p>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>History</CardTitle></CardHeader>
            <CardContent>
              <ol className="flex flex-col gap-3 border-l border-border pl-4 text-sm">
                {(events ?? []).map((e) => (
                  <li key={e.id}>
                    <p className="font-medium">{ORDER_STATUS_LABEL[e.to_status as OrderStatus]}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(e.created_at, tz)} · {e.actor_type}
                      {e.note ? ` · ${CANCEL_REASONS.find((r) => r.value === e.note)?.label ?? e.note}` : ""}
                    </p>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader><CardTitle className="text-base">Customer</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-1 text-sm">
              <p className="font-medium">{order.customer_name ?? "—"}</p>
              <p className="text-muted-foreground">{order.customer_phone}</p>
              {ctx.permissions.has("customers.view") ? (
                <Link href={`/app/customers/${order.customer_id}`} className="mt-1 text-xs underline-offset-4 hover:underline">Customer history →</Link>
              ) : null}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">Fulfilment</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-1 text-sm">
              <p><Badge variant="secondary" className="capitalize">{order.fulfilment_method}</Badge></p>
              <p>{formatDateTime(order.slot_starts_at, tz)} – {formatTime(order.slot_ends_at, tz)}</p>
              {order.delivery_address ? <p className="text-muted-foreground">{order.delivery_address}</p> : null}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Payment</CardTitle>
              <CardDescription>UPI verification arrives in Phase 3. Orders are confirmed only after you approve payment.</CardDescription>
            </CardHeader>
            <CardContent className="text-sm">
              <p className="capitalize">{order.payment_status.replace(/_/g, " ")}</p>
              {order.expires_at ? <p className="text-muted-foreground">Hold expires {formatTime(order.expires_at, tz)}</p> : null}
            </CardContent>
          </Card>

          {next.length || canCancel ? (
            <Card>
              <CardHeader><CardTitle className="text-base">Actions</CardTitle></CardHeader>
              <CardContent className="flex flex-col gap-4">
                {next.map((to) => (
                  <ActionForm key={to} action={changeOrderStatus} className="gap-2">
                    <input type="hidden" name="order_id" value={order.id} />
                    <input type="hidden" name="to" value={to} />
                    <SubmitButton pendingText="Updating…">{ACTION_LABEL[to] ?? ORDER_STATUS_LABEL[to]}</SubmitButton>
                  </ActionForm>
                ))}
                {canCancel ? (
                  <ActionForm action={changeOrderStatus} className="gap-2">
                    <input type="hidden" name="order_id" value={order.id} />
                    <input type="hidden" name="to" value="cancelled" />
                    <Field name="reason" label="Cancel order">
                      <NativeSelect defaultValue="">
                        <option value="" disabled>Choose a reason…</option>
                        {CANCEL_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                      </NativeSelect>
                    </Field>
                    <SubmitButton variant="destructive" pendingText="Cancelling…">Cancel order</SubmitButton>
                  </ActionForm>
                ) : null}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
