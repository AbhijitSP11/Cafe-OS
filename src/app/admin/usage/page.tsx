import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SegmentedNav } from "@/components/app/segmented-nav";
import { PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatPaise } from "@/lib/money";
import { platformUsage } from "@/lib/platform/queries";
import { monthRange } from "@/lib/validation/platform";

export const metadata = { title: "Usage" };

export default async function UsagePage({ searchParams }: PageProps<"/admin/usage">) {
  await requirePlatformAdmin();
  const { month } = await searchParams;
  const range = monthRange(typeof month === "string" ? month : undefined);
  const admin = createAdminClient();
  const [usage, { data: tenants }, { data: subs }] = await Promise.all([
    platformUsage(admin, range.from, range.to),
    admin.from("tenants").select("id, name, status"),
    admin.from("subscriptions").select("tenant_id, plan_code, plans(name, orders_per_month, staff_seats)"),
  ]);
  const name = new Map((tenants ?? []).map((t) => [t.id, t]));
  const plan = new Map(
    (subs ?? []).map((s) => [s.tenant_id, s.plans as unknown as { name: string; orders_per_month: number | null; staff_seats: number | null } | null]),
  );
  const rows = [...usage].sort((a, b) => b.orders - a.orders || (name.get(a.tenant_id)?.name ?? "").localeCompare(name.get(b.tenant_id)?.name ?? ""));
  const total = (k: keyof (typeof usage)[number]) => usage.reduce((n, u) => n + Number(u[k]), 0);

  return (
    <>
      <PageHeader title="Usage" description="Activity per business for a calendar month (IST). Limits come from each business's plan and are not enforced yet." />
      <div className="mb-4">
        <SegmentedNav label="Month" active={range.month} items={range.options.map((o) => ({ key: o.value, label: o.label, href: `/admin/usage?month=${o.value}` }))} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>By business</CardTitle>
          <CardDescription>
            {total("orders")} orders · {formatPaise(total("confirmed_sales_paise"))} confirmed sales · {total("inbound_messages")} WhatsApp messages received · {total("notifications_sent")} updates sent
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="px-5 py-2 font-medium">Business</th>
                <th className="py-2 font-medium">Plan</th>
                <th className="py-2 text-right font-medium">Orders</th>
                <th className="py-2 text-right font-medium">Paid</th>
                <th className="py-2 text-right font-medium">Sales</th>
                <th className="py-2 text-right font-medium">New customers</th>
                <th className="py-2 text-right font-medium">Messages in</th>
                <th className="py-2 text-right font-medium">Updates sent</th>
                <th className="px-5 py-2 text-right font-medium">Members</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => {
                const t = name.get(u.tenant_id);
                const p = plan.get(u.tenant_id);
                const overOrders = p?.orders_per_month != null && u.orders > p.orders_per_month;
                const overSeats = p?.staff_seats != null && u.active_members > p.staff_seats;
                return (
                  <tr key={u.tenant_id} className="border-t border-border">
                    <td className="px-5 py-2.5">
                      <Link href={`/admin/businesses/${u.tenant_id}`} className="font-medium hover:underline">{t?.name ?? "—"}</Link>
                      {t && t.status !== "active" ? <span className="ml-2 text-xs capitalize text-muted-foreground">{t.status}</span> : null}
                    </td>
                    <td className="py-2.5 text-muted-foreground">{p?.name ?? "—"}</td>
                    <td className="py-2.5 text-right tabular-nums">
                      {u.orders}
                      {p?.orders_per_month != null ? <span className="text-muted-foreground"> / {p.orders_per_month}</span> : null}
                      {overOrders ? <Badge variant="warning" className="ml-2">Over plan</Badge> : null}
                    </td>
                    <td className="py-2.5 text-right tabular-nums">{u.confirmed_orders}</td>
                    <td className="py-2.5 text-right tabular-nums">{formatPaise(u.confirmed_sales_paise)}</td>
                    <td className="py-2.5 text-right tabular-nums">{u.new_customers}</td>
                    <td className="py-2.5 text-right tabular-nums">{u.inbound_messages}</td>
                    <td className="py-2.5 text-right tabular-nums">
                      {u.notifications_sent}
                      {u.notifications_failed ? <span className="text-destructive"> · {u.notifications_failed} failed</span> : null}
                    </td>
                    <td className="px-5 py-2.5 text-right tabular-nums">
                      {u.active_members}
                      {p?.staff_seats != null ? <span className="text-muted-foreground"> / {p.staff_seats}</span> : null}
                      {overSeats ? <Badge variant="warning" className="ml-2">Over plan</Badge> : null}
                    </td>
                  </tr>
                );
              })}
              {!rows.length ? <tr><td colSpan={9} className="px-5 py-8 text-center text-muted-foreground">No businesses yet.</td></tr> : null}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </>
  );
}
