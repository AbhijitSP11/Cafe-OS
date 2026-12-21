import Link from "next/link";
import { CircleCheck, ImageOff, ShieldAlert, TriangleAlert } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { InitialsAvatar } from "@/components/app/avatar";
import { SegmentedNav } from "@/components/app/segmented-nav";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getTenantTimezone } from "@/lib/tenant-settings";
import { formatDateTime, formatSlotTime } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { reasonLabel } from "@/lib/orders";
import { signedProofUrls } from "@/lib/payments/proofs";
import { formatPhone } from "@/lib/utils";
import { ReviewActions } from "./review-actions";

export const metadata = { title: "Payments" };

const FILTERS = [
  { key: "submitted", label: "To review" },
  { key: "verified", label: "Approved" },
  { key: "rejected", label: "Rejected" },
] as const;
type Filter = (typeof FILTERS)[number]["key"];

type Submission = {
  id: string;
  order_id: string;
  amount_paise: number;
  utr: string;
  screenshot_path: string | null;
  status: Filter;
  duplicate_of_order_id: string | null;
  submitted_at: string;
  reviewed_at: string | null;
  review_note: string | null;
};

export default async function PaymentsPage({ searchParams }: PageProps<"/app/payments">) {
  const ctx = await requireTenant("payments.verify");
  const tenantId = ctx.tenant.tenantId;
  const tz = await getTenantTimezone(tenantId);
  const sp = await searchParams;
  const flash = /^\d{1,9}$/.test(String(sp.approved ?? ""))
    ? { ok: true, text: `Order #${sp.approved} confirmed. It's now on the kitchen board.` }
    : /^\d{1,9}$/.test(String(sp.rejected ?? ""))
      ? { ok: false, text: `Payment for order #${sp.rejected} rejected. The customer can send a new reference, or you can cancel the order.` }
      : null;
  const filter: Filter = FILTERS.some((f) => f.key === sp.status) ? (sp.status as Filter) : "submitted";

  const supabase = await createClient();
  const [{ data: subs }, { count: openCount }] = await Promise.all([
    supabase
      .from("payment_submissions")
      .select("id, order_id, amount_paise, utr, screenshot_path, status, duplicate_of_order_id, submitted_at, reviewed_at, review_note")
      .eq("tenant_id", tenantId)
      .eq("status", filter)
      .order(filter === "submitted" ? "submitted_at" : "reviewed_at", { ascending: filter === "submitted" })
      .limit(50)
      .returns<Submission[]>(),
    supabase.from("payment_submissions").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", "submitted"),
  ]);
  const list = subs ?? [];

  const orderIds = [...new Set(list.flatMap((s) => [s.order_id, s.duplicate_of_order_id].filter(Boolean) as string[]))];
  const { data: orders } = orderIds.length
    ? await supabase
        .from("orders")
        .select("id, order_number, customer_name, customer_phone, total_paise, status, fulfilment_method, slot_starts_at")
        .eq("tenant_id", tenantId)
        .in("id", orderIds)
    : { data: [] };
  const byId = new Map((orders ?? []).map((o) => [o.id, o]));
  const urls = await signedProofUrls(tenantId, list.map((s) => s.screenshot_path).filter(Boolean) as string[]);

  return (
    <>
      <PageHeader
        title="Payments"
        description="Check each UTR in your bank or UPI app before approving. A screenshot alone is never proof of payment."
      />
      {flash ? (
        <p role="status" className={`mb-4 flex items-center gap-2 rounded-lg border p-3 text-sm ${flash.ok ? "border-success/30 bg-success/10 text-success" : "border-border bg-tint/[0.03] text-foreground"}`}>
          {flash.ok ? <CircleCheck className="size-4 shrink-0" aria-hidden /> : null}{flash.text}
        </p>
      ) : null}
      <div className="mb-4">
        <SegmentedNav
          label="Filter payments"
          active={filter}
          items={FILTERS.map((f) => ({
            key: f.key,
            label: f.key === "submitted" && openCount ? `${f.label} (${openCount})` : f.label,
            href: `/app/payments?status=${f.key}`,
          }))}
        />
      </div>

      {!list.length ? (
        <Card>
          <CardContent className="px-5 py-16 text-center">
            <span className="mx-auto grid size-11 place-items-center rounded-2xl border border-border bg-tint/[0.04] text-muted-foreground"><CircleCheck className="size-5" aria-hidden /></span>
            <p className="mt-3 font-medium">{filter === "submitted" ? "Nothing to review" : "No payments here yet"}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {filter === "submitted" ? "When a customer sends a UPI reference, it shows up here." : "Reviewed payments appear here."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className="flex flex-col gap-4">
          {list.map((s) => {
            const order = byId.get(s.order_id);
            const dup = s.duplicate_of_order_id ? byId.get(s.duplicate_of_order_id) : null;
            const mismatch = order && order.total_paise !== s.amount_paise;
            const url = s.screenshot_path ? urls[s.screenshot_path] : null;
            return (
              <li key={s.id}>
                <Card className="overflow-hidden">
                  <CardContent className="grid gap-5 p-5 md:grid-cols-[1fr_auto]">
                    <div className="flex min-w-0 flex-col gap-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <InitialsAvatar label={order?.customer_name ?? order?.customer_phone ?? "?"} className="size-10 text-xs" />
                          <div className="min-w-0">
                            <p className="font-medium">
                              {order ? <Link href={`/app/orders/${order.id}`} className="font-mono hover:underline underline-offset-4">#{order.order_number}</Link> : "Order"}
                              {" · "}{order?.customer_name ?? "—"}
                            </p>
                            <p className="text-xs tabular-nums text-muted-foreground">
                              {formatPhone(order?.customer_phone)} · {order ? <span className="capitalize">{order.fulfilment_method}</span> : null} {order ? formatSlotTime(order.slot_starts_at, tz) : ""}
                            </p>
                          </div>
                        </div>
                        <p className="text-2xl font-semibold tracking-tight tabular-nums">{formatPaise(s.amount_paise)}</p>
                      </div>

                      <dl className="grid gap-3 text-sm sm:grid-cols-3">
                        <div>
                          <dt className="text-xs text-muted-foreground">UTR / UPI reference</dt>
                          <dd className="mt-0.5 select-all font-mono text-base tracking-wider tabular-nums">{s.utr.replace(/(\d{4})(?=\d)/g, "$1 ")}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">Submitted</dt>
                          <dd className="mt-0.5">{formatDateTime(s.submitted_at, tz)}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">Status</dt>
                          <dd className="mt-1">
                            {s.status === "submitted" ? <Badge variant="warning">Awaiting your check</Badge> : s.status === "verified" ? <Badge variant="success">Approved</Badge> : <Badge variant="destructive">Rejected</Badge>}
                          </dd>
                        </div>
                      </dl>

                      {dup ? (
                        <p role="note" className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                          <span>
                            This UTR was already sent for <Link href={`/app/orders/${dup.id}`} className="font-medium underline underline-offset-4">order #{dup.order_number}</Link>. One payment can only pay for one order.
                          </span>
                        </p>
                      ) : null}
                      {mismatch ? (
                        <p role="note" className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-warning">
                          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                          <span>The order total is now {formatPaise(order!.total_paise)}.</span>
                        </p>
                      ) : null}

                      {s.status === "submitted" ? (
                        <ReviewActions submissionId={s.id} />
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          {s.status === "verified" ? "Approved" : "Rejected"} {s.reviewed_at ? formatDateTime(s.reviewed_at, tz) : ""}
                          {s.status === "rejected" && s.review_note ? ` · ${reasonLabel(s.review_note)}` : ""}
                        </p>
                      )}
                    </div>

                    <div className="md:w-44">
                      {url ? (
                        <a href={url} target="_blank" rel="noreferrer" className="group block overflow-hidden rounded-lg border border-border bg-muted" title="Open screenshot full size">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={url} alt={`Payment screenshot for order #${order?.order_number ?? ""}`} className="h-56 w-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.02] md:h-64" />
                        </a>
                      ) : (
                        <div className="grid h-20 place-items-center rounded-lg border border-dashed border-border text-xs text-muted-foreground md:h-full md:min-h-32">
                          <span className="flex flex-col items-center gap-1"><ImageOff className="size-4" aria-hidden />No screenshot</span>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
