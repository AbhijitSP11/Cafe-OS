import Link from "next/link";
import { Activity, AlertTriangle, CheckCircle2, CreditCard, IndianRupee, PauseCircle, Plus, Receipt, Rocket, Store } from "lucide-react";
import { StatCard } from "@/components/app/stat-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatPaise } from "@/lib/money";
import { healthProblems, platformHealth, platformUsage } from "@/lib/platform/queries";
import { monthRange } from "@/lib/validation/platform";

export const metadata = { title: "Platform overview" };

export default async function AdminOverview() {
  await requirePlatformAdmin();
  const admin = createAdminClient();
  const range = monthRange(undefined);
  const [{ data: tenants }, { data: subs }, usage, health] = await Promise.all([
    admin.from("tenants").select("id, status"),
    admin.from("subscriptions").select("tenant_id, status, plan_code, trial_ends_at, current_period_end, plans(price_paise)"),
    platformUsage(admin, range.from, range.to),
    platformHealth(admin),
  ]);
  const count = (s: string) => (tenants ?? []).filter((t) => t.status === s).length;
  const subCount = (s: string) => (subs ?? []).filter((x) => x.status === s).length;
  // Recurring revenue from paying plans (placeholder prices until they're set).
  const mrr = (subs ?? [])
    .filter((x) => x.status === "active")
    .reduce((sum, x) => sum + Number((x.plans as unknown as { price_paise: number } | null)?.price_paise ?? 0), 0);
  const orders = usage.reduce((n, u) => n + u.orders, 0);
  const sales = usage.reduce((n, u) => n + u.confirmed_sales_paise, 0);
  const problems = healthProblems(health);
  // The database's clock, so the page stays a pure render.
  const now = new Date(health.checked_at);
  const today = now.toISOString().slice(0, 10);
  const soon = new Date(now.getTime() + 7 * 864e5).toISOString().slice(0, 10);
  const renewals = (subs ?? []).filter(
    (x) => (x.status === "trialing" && x.trial_ends_at && x.trial_ends_at <= soon) || (x.status === "active" && x.current_period_end && x.current_period_end <= soon) || x.status === "past_due",
  ).length;

  return (
    <>
      <PageHeader
        title="Platform overview"
        description="Every business on BatchFlow, their plans and this month's activity."
        actions={<Button asChild><Link href="/admin/businesses/new"><Plus /> Onboard a business</Link></Button>}
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        <StatCard label="Active businesses" icon={Store} tone="emerald" value={String(count("active"))} hint="Live on BatchFlow" href="/admin/businesses" />
        <StatCard label="Onboarding" icon={Rocket} tone="sky" value={String(count("onboarding"))} hint="Still in setup" href="/admin/businesses" />
        <StatCard label="Suspended" icon={PauseCircle} tone="amber" value={String(count("suspended"))} hint="Access paused" href="/admin/businesses" />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:mt-4 sm:gap-4 xl:grid-cols-4">
        <StatCard label="Paying subscriptions" icon={CreditCard} tone="indigo" value={String(subCount("active"))} hint={`${subCount("trialing")} on trial · ${subCount("past_due")} payment due`} href="/admin/subscriptions" />
        <StatCard label="Monthly plan revenue" icon={IndianRupee} tone="violet" value={formatPaise(mrr)} hint="Active plans at their list price" href="/admin/subscriptions" />
        <StatCard label="Orders this month" icon={Receipt} tone="teal" value={String(orders)} hint="Across all businesses" href="/admin/usage" />
        <StatCard label="Confirmed sales this month" icon={IndianRupee} tone="emerald" value={formatPaise(sales)} hint="Businesses' paid orders" href="/admin/usage" />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Activity className="size-4" aria-hidden /> Platform health</CardTitle>
            <CardDescription>Background jobs and WhatsApp delivery. Uptime monitors can poll <code>/api/health</code>.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {problems.length ? (
              <ul className="flex flex-col gap-2">
                {problems.map((p) => (
                  <li key={p} className="flex items-start gap-2 text-warning"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{p}</li>
                ))}
              </ul>
            ) : (
              <p className="flex items-center gap-2 text-success"><CheckCircle2 className="size-4" aria-hidden /> All clear: jobs are moving and nothing failed in the last 24 hours.</p>
            )}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-muted-foreground sm:grid-cols-3">
              <div><dt className="text-xs">Jobs due</dt><dd className="font-medium tabular-nums text-foreground">{health.jobs_due}</dd></div>
              <div><dt className="text-xs">Running</dt><dd className="font-medium tabular-nums text-foreground">{health.jobs_running}</dd></div>
              <div><dt className="text-xs">Retrying</dt><dd className="font-medium tabular-nums text-foreground">{health.jobs_failed}</dd></div>
            </dl>
            <Link href="/admin/integrations" className="text-sm font-medium text-brand hover:underline">Integrations and configuration →</Link>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Needs attention</CardTitle>
            <CardDescription>Trials or billing periods ending within 7 days, and payments due.</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            {renewals ? (
              <p><span className="font-medium tabular-nums">{renewals}</span> subscription{renewals === 1 ? "" : "s"} to follow up. <Link href="/admin/subscriptions" className="font-medium text-brand hover:underline">Open subscriptions →</Link></p>
            ) : (
              <p className="text-muted-foreground">Nothing ends before {new Date(soon).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}.</p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">As of {new Date(today).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
