import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { InitialsAvatar } from "@/components/app/avatar";
import { Button } from "@/components/ui/button";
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
import { CANCEL_REASONS, ORDER_SOURCE_LABEL, ORDER_STATUS_LABEL, PAYMENT_STATUS_LABEL, ORDER_TRANSITIONS, TRANSITION_PERMISSION, reasonLabel, type OrderStatus } from "@/lib/orders";
import { formatPhone } from "@/lib/utils";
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
  const canVerify = ctx.permissions.has("payments.verify");
  const { data: payments } = canVerify
    ? await supabase
        .from("payment_submissions")
        .select("id, utr, status, submitted_at, review_note, duplicate_of_order_id")
        .eq("tenant_id", ctx.tenant.tenantId)
        .eq("order_id", id)
        .order("submitted_at", { ascending: false })
    : { data: [] };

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
        description={`Placed ${formatDateTime(order.created_at, tz)} via ${ORDER_SOURCE_LABEL[order.source] ?? order.source}`}
        actions={<Button asChild variant="outline" size="sm"><Link href="/app/orders"><ArrowLeft /> All orders</Link></Button>}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem] *:min-w-0">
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
                  <tr className="border-t border-border bg-tint/[0.02] font-semibold"><td className="px-5 py-3" colSpan={2}>Total</td><td className="py-3 pr-5 text-right tabular-nums">{formatPaise(order.total_paise)}</td></tr>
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
              <ol className="relative flex flex-col gap-4 pl-6 text-sm before:absolute before:inset-y-1.5 before:left-[0.3125rem] before:w-px before:bg-border">
                {(events ?? []).map((e) => (
                  <li key={e.id} className="relative">
                    <span aria-hidden className="absolute -left-6 top-1 size-2.5 rounded-full border-2 border-card bg-muted-foreground ring-1 ring-tint/15" />
                    <p className="font-medium">{ORDER_STATUS_LABEL[e.to_status as OrderStatus]}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(e.created_at, tz)} · {e.actor_type}
                      {e.note ? ` · ${reasonLabel(e.note)}` : ""}
                    </p>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader><CardTitle>Customer</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-1 text-sm">
              <div className="flex items-center gap-3">
                <InitialsAvatar label={order.customer_name ?? order.customer_phone} className="size-10 text-xs" />
                <div className="min-w-0">
                  <p className="font-medium">{order.customer_name ?? "—"}</p>
                  <p className="tabular-nums text-muted-foreground">{formatPhone(order.customer_phone)}</p>
                </div>
              </div>
              {ctx.permissions.has("customers.view") ? (
                <Link href={`/app/customers/${order.customer_id}`} className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline underline-offset-4">Customer history <ArrowRight className="size-3.5" aria-hidden /></Link>
              ) : null}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Fulfilment</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-1 text-sm">
              <p><Badge variant="secondary" className="capitalize">{order.fulfilment_method}</Badge></p>
              <p>{formatDateTime(order.slot_starts_at, tz)} – {formatTime(order.slot_ends_at, tz)}</p>
              {order.delivery_address ? <p className="text-muted-foreground">{order.delivery_address}</p> : null}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Payment</CardTitle>
              <CardDescription>The order is confirmed only after a UPI reference is checked and approved.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm">
              <p className="font-medium">{PAYMENT_STATUS_LABEL[order.payment_status] ?? order.payment_status.replace(/_/g, " ")}</p>
              {order.expires_at ? <p className="text-muted-foreground">Hold expires {formatTime(order.expires_at, tz)}</p> : null}
              {(payments ?? []).map((p) => (
                <div key={p.id} className="rounded-md border border-border p-3">
                  <p className="font-mono tabular-nums tracking-wider">{p.utr}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(p.submitted_at, tz)} · {p.status === "submitted" ? "awaiting check" : p.status === "verified" ? "approved" : `rejected${p.review_note ? ` (${reasonLabel(p.review_note)})` : ""}`}
                  </p>
                  {p.duplicate_of_order_id ? <p className="mt-1 text-xs text-destructive">UTR already used on another order</p> : null}
                </div>
              ))}
              {canVerify && order.status === "payment_review" ? (
                <Button asChild size="sm"><Link href="/app/payments">Review payment</Link></Button>
              ) : null}
            </CardContent>
          </Card>

          {next.length || canCancel ? (
            <Card>
              <CardHeader><CardTitle>Actions</CardTitle></CardHeader>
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
