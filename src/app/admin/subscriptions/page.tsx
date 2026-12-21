import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatPaise } from "@/lib/money";
import { subscriptionStatusLabel } from "@/lib/validation/platform";
import { savePlan } from "../actions";

export const metadata = { title: "Subscriptions" };

const STATUS_VARIANT = { trialing: "info", active: "success", past_due: "warning", cancelled: "secondary" } as const;
const fmtDate = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");

export default async function SubscriptionsPage() {
  await requirePlatformAdmin();
  const admin = createAdminClient();
  const [{ data: plans }, { data: subs }] = await Promise.all([
    admin.from("plans").select("*").order("sort"),
    admin
      .from("subscriptions")
      .select("tenant_id, plan_code, status, trial_ends_at, current_period_end, updated_at, tenants(name, status)")
      .order("updated_at", { ascending: false }),
  ]);
  const planName = new Map((plans ?? []).map((p) => [p.code, p.name as string]));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <PageHeader
        title="Subscriptions"
        description="Plans and billing status per business. Billing is collected outside BatchFlow for now; record each payment here."
      />
      <Card>
        <CardHeader><CardTitle>Businesses</CardTitle><CardDescription>Open a business to change its plan, status or billing period.</CardDescription></CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="px-5 py-2 font-medium">Business</th><th className="py-2 font-medium">Plan</th><th className="py-2 font-medium">Status</th><th className="px-5 py-2 font-medium">Renews or ends</th></tr>
            </thead>
            <tbody>
              {(subs ?? []).map((s) => {
                const t = s.tenants as unknown as { name: string; status: string } | null;
                const ends = s.status === "trialing" ? s.trial_ends_at : s.current_period_end;
                const overdue = ends !== null && ends < today && s.status !== "cancelled";
                return (
                  <tr key={s.tenant_id} className="border-t border-border hover:bg-accent/40">
                    <td className="px-5 py-2.5">
                      <Link href={`/admin/businesses/${s.tenant_id}#subscription`} className="font-medium hover:underline">{t?.name ?? "—"}</Link>
                      {t?.status !== "active" ? <span className="ml-2 text-xs capitalize text-muted-foreground">{t?.status}</span> : null}
                    </td>
                    <td className="py-2.5">{planName.get(s.plan_code) ?? s.plan_code}</td>
                    <td className="py-2.5"><Badge variant={STATUS_VARIANT[s.status as keyof typeof STATUS_VARIANT]}>{subscriptionStatusLabel[s.status as keyof typeof subscriptionStatusLabel]}</Badge></td>
                    <td className={`px-5 py-2.5 tabular-nums ${overdue ? "font-medium text-warning" : "text-muted-foreground"}`}>
                      {fmtDate(ends)}{overdue ? " · passed" : ""}
                    </td>
                  </tr>
                );
              })}
              {!subs?.length ? <tr><td colSpan={4} className="px-5 py-8 text-center text-muted-foreground">No businesses yet.</td></tr> : null}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <h2 className="mb-3 mt-8 text-base font-semibold">Plans</h2>
      <p className="mb-4 text-sm text-muted-foreground">Prices and limits are placeholders until you set them. Limits are shown on the Usage page; they don&apos;t block orders.</p>
      <div className="grid gap-4 md:grid-cols-2 *:min-w-0">
        {(plans ?? []).map((p) => (
          <Card key={p.code}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {p.name} <span className="font-mono text-xs font-normal text-muted-foreground">{p.code}</span>
                {!p.is_active ? <Badge variant="secondary">Hidden</Badge> : null}
              </CardTitle>
              <CardDescription>{formatPaise(p.price_paise)} / month · {p.orders_per_month ?? "Unlimited"} orders · {p.staff_seats ?? "Unlimited"} members</CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={savePlan} className="grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="code" value={p.code} />
                <Field name="name" id={`${p.code}-name`} label="Name"><Input defaultValue={p.name} /></Field>
                <Field name="price_rupees" id={`${p.code}-price_rupees`} label="Price per month (₹)"><Input type="number" min={0} step="1" inputMode="decimal" defaultValue={p.price_paise / 100} /></Field>
                <Field name="orders_per_month" id={`${p.code}-orders_per_month`} label="Orders per month" hint="Blank for unlimited."><Input type="number" min={1} defaultValue={p.orders_per_month ?? ""} /></Field>
                <Field name="staff_seats" id={`${p.code}-staff_seats`} label="Team members" hint="Blank for unlimited."><Input type="number" min={1} defaultValue={p.staff_seats ?? ""} /></Field>
                <Field name="description" id={`${p.code}-description`} label="Description" className="sm:col-span-2"><Textarea rows={2} defaultValue={p.description ?? ""} /></Field>
                <label className="flex items-center gap-2 text-sm sm:col-span-2">
                  <input type="checkbox" name="is_active" id={`${p.code}-is_active`} defaultChecked={p.is_active} className="size-4 accent-[var(--color-brand)]" /> Offered to new businesses
                </label>
                <div className="sm:col-span-2"><SubmitButton size="sm" pendingText="Saving…">Save plan</SubmitButton></div>
              </ActionForm>
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}
