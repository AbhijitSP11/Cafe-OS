import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { addDays, todayInTimezone, zonedToUtc } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { VALUE_STATUSES } from "@/lib/customers";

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
  const awaitingPayment = orders.filter((o) => o.status === "payment_pending" || o.status === "payment_review").length;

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

  return (
    <>
      <PageHeader title="Overview" description={`Today, ${today}`} />
      {denied ? (
        <p role="alert" className="mb-4 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
          Your role doesn&apos;t have access to that page.
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Metric
          label="Remaining batch capacity"
          value={cap.total ? `${remaining} / ${cap.total}` : "No batches"}
          hint={cap.total ? `${cap.reserved} reserved · ${cap.committed} confirmed` : "No production batches for today"}
          href={canSeeInventory ? "/app/inventory" : undefined}
        />
        <Metric label="Active products" value={String(activeProducts ?? 0)} href={ctx.permissions.has("menu.manage") ? "/app/menu" : undefined} />
        <Metric
          label="Today's orders"
          value={canSeeOrders ? String(orders.length) : "—"}
          hint={ctx.permissions.has("reports.view") ? `${formatPaise(confirmedSales)} confirmed sales` : undefined}
          href={canSeeOrders ? "/app/orders?status=all" : undefined}
        />
        <Metric
          label="Awaiting payment"
          value={canSeeOrders ? String(awaitingPayment) : "—"}
          hint="Not counted as sales until you verify payment"
          href={canSeeOrders ? "/app/orders?status=payment_pending" : undefined}
        />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Setup checklist</CardTitle>
            <CardDescription>What&apos;s left before customers can order.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2">
              {checklist.map((item) => (
                <li key={item.label} className="flex items-center gap-2 text-sm">
                  {item.done ? (
                    <CheckCircle2 className="size-4 text-emerald-400" aria-label="Done" />
                  ) : (
                    <Circle className="size-4 text-muted-foreground" aria-label="Not done" />
                  )}
                  {item.href && !item.done && ctx.permissions.has("settings.manage") ? (
                    <Link href={item.href} className="underline-offset-4 hover:underline">{item.label}</Link>
                  ) : (
                    <span className={item.done ? "text-muted-foreground" : undefined}>{item.label}</span>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Business status</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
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
              <span className="text-muted-foreground">
                {[settings?.pickup_enabled && "Pickup", settings?.delivery_enabled && "Delivery"].filter(Boolean).join(" · ") || "None enabled"}
              </span>
            </Row>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Metric({ label, value, hint, href }: { label: string; value: string; hint?: string; href?: string }) {
  const body = (
    <Card className={href ? "transition-colors hover:border-primary/50" : undefined}>
      <CardHeader className="pb-2">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      {hint ? <CardContent className="text-xs text-muted-foreground">{hint}</CardContent> : null}
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}
