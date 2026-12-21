import Link from "next/link";
import { Boxes, ChefHat, CheckCircle2, ChevronRight, Circle, Clock3, IndianRupee, PackageCheck, Receipt, Utensils } from "lucide-react";
import { StatCard } from "@/components/app/stat-card";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { addDays, formatDate, todayInTimezone, zonedToUtc } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { VALUE_STATUSES } from "@/lib/customers";
import { cn } from "@/lib/utils";

export const metadata = { title: "Overview" };

const WHATSAPP_LABEL = {
  not_connected: "Not connected",
  pending: "Setup in progress",
  test: "Test number only",
  production: "Live",
} as const;

export default async function OverviewPage({ searchParams }: PageProps<"/app">) {
  const ctx = await requireTenant("dashboard.view");
  const { denied } = await searchParams;
  const supabase = await createClient();

  const { data: settings } = await supabase
    .from("tenant_settings")
    .select("timezone, upi_id, operating_hours, pickup_enabled, delivery_enabled, whatsapp_status")
    .eq("tenant_id", ctx.tenant.tenantId)
    .single();

  const tz = settings?.timezone ?? "Asia/Kolkata";
  const today = todayInTimezone(tz);
  const dayStart = zonedToUtc(today, "00:00", tz).toISOString();
  const dayEnd = zonedToUtc(addDays(today, 1), "00:00", tz).toISOString();
  const canSeeOrders = ctx.permissions.has("orders.view");
  const [{ data: batches }, { count: activeProducts }, { data: todaysOrders }] = await Promise.all([
    supabase
      .from("inventory_batches")
      .select("total_capacity, reserved_qty, committed_qty, status")
      .eq("tenant_id", ctx.tenant.tenantId)
      .eq("batch_date", today),
    supabase
      .from("products")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", ctx.tenant.tenantId)
      .eq("status", "active"),
    canSeeOrders
      ? supabase.from("orders").select("status, total_paise").eq("tenant_id", ctx.tenant.tenantId).gte("created_at", dayStart).lt("created_at", dayEnd)
      : Promise.resolve({ data: [] as { status: string; total_paise: number }[] }),
  ]);
  const orders = todaysOrders ?? [];
  const confirmedSales = orders.filter((o) => VALUE_STATUSES.includes(o.status)).reduce((sum, o) => sum + o.total_paise, 0);
  const awaitingPayment = orders.filter((o) => o.status === "payment_pending").length;
  const toVerify = orders.filter((o) => o.status === "payment_review").length;
  const inKitchen = orders.filter((o) => o.status === "confirmed" || o.status === "preparing").length;
  const ready = orders.filter((o) => o.status === "ready").length;

  const cap = (batches ?? []).reduce(
    (acc, b) => ({
      total: acc.total + b.total_capacity,
      reserved: acc.reserved + b.reserved_qty,
      committed: acc.committed + b.committed_qty,
    }),
    { total: 0, reserved: 0, committed: 0 },
  );
  const remaining = cap.total - cap.reserved - cap.committed;

  const hasHours = Object.values((settings?.operating_hours ?? {}) as Record<string, { open?: boolean }>).some((d) => d?.open);
  const checklist = [
    { done: Boolean(settings?.upi_id), label: "Add your UPI ID", href: "/app/settings#payments" },
    { done: hasHours, label: "Set operating hours", href: "/app/settings#hours" },
    { done: Boolean(settings?.pickup_enabled || settings?.delivery_enabled), label: "Enable pickup or delivery", href: "/app/settings#fulfilment" },
    { done: (activeProducts ?? 0) > 0, label: "Publish at least one product", href: "/app/menu" },
    { done: settings?.whatsapp_status === "production", label: "Connect WhatsApp (done with BatchFlow support)", href: null },
  ];

  const canSeeInventory = ctx.permissions.has("inventory.manage");
  const doneCount = checklist.filter((c) => c.done).length;

  return (
    <>
      <PageHeader
        eyebrow={<span className="inline-flex items-center gap-2"><span className="size-1.5 rounded-full bg-success shadow-[0_0_0_3px_oklch(0.74_0.1_162/0.18)]" />Today · {formatDate(today)}</span>}
        title={ctx.tenant.name}
        description="Here is how today is shaping up across orders, payments and production."
      />
      {denied ? (
        <p role="alert" className="mb-4 rounded-xl border border-destructive/25 bg-destructive/10 p-3 text-sm text-destructive">
          Your role doesn&apos;t have access to that page.
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          label="Remaining batch capacity"
          icon={Boxes} tone="amber"
          value={cap.total ? String(remaining) : "No batches"}
          unit={cap.total ? `/ ${cap.total}` : undefined}
          progress={cap.total ? { committed: cap.committed / cap.total, reserved: cap.reserved / cap.total } : undefined}
          hint={cap.total ? `${cap.reserved} reserved · ${cap.committed} confirmed` : "No production batches for today"}
          href={canSeeInventory ? "/app/inventory" : undefined}
        />
        <StatCard label="Active products" icon={Utensils} tone="violet" value={String(activeProducts ?? 0)} hint="Available for customers to order" href={ctx.permissions.has("menu.manage") ? "/app/menu" : undefined} />
        <StatCard
          label="Today's orders"
          icon={Receipt} tone="indigo"
          value={canSeeOrders ? String(orders.length) : "—"}
          hint={ctx.permissions.has("reports.view") ? `${formatPaise(confirmedSales)} confirmed sales` : undefined}
          href={canSeeOrders ? "/app/orders?status=all" : undefined}
        />
        <StatCard
          label="Awaiting payment"
          icon={Clock3} tone="sky"
          value={canSeeOrders ? String(awaitingPayment) : "—"}
          hint="Reserved, payment not sent yet"
          href={canSeeOrders ? "/app/orders?status=payment_pending" : undefined}
        />
      </div>

      {canSeeOrders ? (
        <div className="mt-3 grid grid-cols-2 gap-3 sm:mt-4 sm:gap-4 xl:grid-cols-4">
          <StatCard label="Payments to verify" icon={IndianRupee} tone="emerald" value={String(toVerify)} hint="Customers sent a UPI reference" href={ctx.permissions.has("payments.verify") ? "/app/payments" : undefined} />
          <StatCard label="In the kitchen" icon={ChefHat} tone="amber" value={String(inKitchen)} hint="Confirmed or being prepared" href={ctx.permissions.has("kitchen.operate") ? "/app/kitchen" : undefined} />
          <StatCard label="Ready" icon={PackageCheck} tone="teal" value={String(ready)} hint="Waiting for pickup or dispatch" href={ctx.permissions.has("kitchen.operate") ? "/app/kitchen" : undefined} />
          <StatCard label="Confirmed sales" icon={Receipt} tone="indigo" value={ctx.permissions.has("reports.view") ? formatPaise(confirmedSales) : "—"} hint="Today, payment approved" href={ctx.permissions.has("reports.view") ? "/app/reports?range=today" : undefined} />
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.4fr_1fr] *:min-w-0">
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
              <CardTitle>Setup checklist</CardTitle>
              <CardDescription>What&apos;s left before customers can order.</CardDescription>
            </div>
            <span className="shrink-0 rounded-full border border-border bg-tint/[0.04] px-2.5 py-1 text-xs font-medium tabular-nums text-muted-foreground">
              {doneCount} of {checklist.length} done
            </span>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${doneCount} of ${checklist.length} steps done`}>
              <div className="h-full rounded-full bg-brand" style={{ width: `${(doneCount / checklist.length) * 100}%` }} />
            </div>
            <ul className="flex flex-col gap-1.5">
              {checklist.map((item) => {
                const linked = item.href && !item.done && ctx.permissions.has("settings.manage");
                const body = (
                  <>
                    {item.done ? (
                      <CheckCircle2 className="size-[1.125rem] shrink-0 text-success" aria-label="Done" />
                    ) : (
                      <Circle className="size-[1.125rem] shrink-0 text-muted-foreground/60" aria-label="Not done" />
                    )}
                    <span className={cn("flex-1", item.done && "text-muted-foreground line-through decoration-muted-foreground/40")}>{item.label}</span>
                    {linked ? <ChevronRight className="size-4 text-muted-foreground" aria-hidden /> : null}
                  </>
                );
                const cls = cn(
                  "flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm",
                  item.done ? "border-transparent bg-tint/[0.02]" : "border-border bg-tint/[0.035]",
                );
                return (
                  <li key={item.label}>
                    {linked ? (
                      <Link href={item.href!} className={cn(cls, "transition-colors hover:border-tint/15 hover:bg-tint/[0.05]")}>{body}</Link>
                    ) : (
                      <div className={cls}>{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
        <Card className="self-start">
          <CardHeader>
            <CardTitle>Business status</CardTitle>
            <CardDescription>Channels and fulfilment at a glance.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <dl className="divide-y divide-border border-t border-border text-sm">
              <Row label="Workspace">
                <Badge variant={ctx.tenant.status === "active" ? "success" : "warning"} className="capitalize">
                  {ctx.tenant.status}
                </Badge>
              </Row>
              <Row label="WhatsApp">
                <Badge variant={settings?.whatsapp_status === "production" ? "success" : "secondary"}>
                  {WHATSAPP_LABEL[(settings?.whatsapp_status ?? "not_connected") as keyof typeof WHATSAPP_LABEL]}
                </Badge>
              </Row>
              <Row label="Fulfilment">
                <span className="text-foreground/90">
                  {[settings?.pickup_enabled && "Pickup", settings?.delivery_enabled && "Delivery"].filter(Boolean).join(" · ") || "None enabled"}
                </span>
              </Row>
            </dl>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-3.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
