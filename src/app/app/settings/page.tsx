import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { BUSINESS_CATEGORIES, DAYS, DAY_LABEL, TIMEZONES, type OperatingHours } from "@/lib/validation/settings";
import { updateFulfilment, updateHours, updatePayments, updateProfile } from "./actions";
import { subscriptionStatusLabel as SUB_LABEL } from "@/lib/validation/platform";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const ctx = await requireTenant("settings.manage");
  const supabase = await createClient();
  const { data: s } = await supabase.from("tenant_settings").select("*").eq("tenant_id", ctx.tenant.tenantId).single();
  if (!s) throw new Error("Tenant settings missing");
  const hours = (s.operating_hours ?? {}) as OperatingHours;
  const { data: sub } = await supabase
    .from("subscriptions")
    .select("status, trial_ends_at, current_period_end, plans(name)")
    .eq("tenant_id", ctx.tenant.tenantId)
    .maybeSingle();
  const planName = (sub?.plans as unknown as { name: string } | null)?.name;
  const planEnds = sub?.status === "trialing" ? sub.trial_ends_at : sub?.current_period_end;

  return (
    <>
      <PageHeader
        title="Settings"
        description={`${ctx.tenant.name} · ${ctx.tenant.slug}`}
        actions={
          ctx.permissions.has("team.manage") ? (
            <Button asChild variant="outline"><Link href="/app/settings/team">Manage team</Link></Button>
          ) : null
        }
      />
      {sub ? (
        <p className="mb-4 text-sm text-muted-foreground">
          Plan: <span className="font-medium text-foreground">{planName ?? "—"}</span>
          {" · "}{SUB_LABEL[sub.status as keyof typeof SUB_LABEL] ?? sub.status}
          {planEnds ? ` until ${new Date(`${planEnds}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}` : ""}
          . Contact Viora Tech to change it.
        </p>
      ) : null}
      <div className="grid gap-6 xl:grid-cols-2 *:min-w-0">
        <Card id="profile">
          <CardHeader>
            <CardTitle>Business profile</CardTitle>
            <CardDescription>Shown to customers in WhatsApp and on order confirmations.</CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={updateProfile}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field name="owner_name" label="Owner name"><Input defaultValue={s.owner_name ?? ""} /></Field>
                <Field name="category" label="Category">
                  <NativeSelect defaultValue={s.category ?? ""}>
                    <option value="">Choose…</option>
                    {BUSINESS_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                  </NativeSelect>
                </Field>
              </div>
              <Field name="description" label="Description"><Textarea defaultValue={s.description ?? ""} /></Field>
              <Field name="logo_url" label="Logo URL" hint="Logo upload arrives with storage in Phase 3."><Input type="url" defaultValue={s.logo_url ?? ""} /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field name="brand_primary" label="Brand color"><Input type="color" className="h-9 p-1" defaultValue={s.brand_primary} /></Field>
                <Field name="brand_accent" label="Accent color"><Input type="color" className="h-9 p-1" defaultValue={s.brand_accent} /></Field>
                <Field name="contact_phone" label="Contact phone"><Input type="tel" defaultValue={s.contact_phone ?? ""} placeholder="+919876543210" /></Field>
                <Field name="contact_email" label="Contact email"><Input type="email" defaultValue={s.contact_email ?? ""} /></Field>
              </div>
              <Field name="address" label="Address"><Textarea defaultValue={s.address ?? ""} /></Field>
              <SubmitButton className="self-start">Save profile</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Card id="payments">
            <CardHeader>
              <CardTitle>UPI payments</CardTitle>
              <CardDescription>Customers pay this UPI ID directly. You verify each payment yourself.</CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={updatePayments}>
                <Field name="upi_id" label="UPI ID"><Input defaultValue={s.upi_id ?? ""} placeholder="yourname@okaxis" autoComplete="off" /></Field>
                <Field name="upi_payee_name" label="Payee name"><Input defaultValue={s.upi_payee_name ?? ""} /></Field>
                <SubmitButton className="self-start">Save UPI details</SubmitButton>
              </ActionForm>
            </CardContent>
          </Card>

          <Card id="fulfilment">
            <CardHeader>
              <CardTitle>Pickup and delivery</CardTitle>
              <CardDescription>Slots and slot capacity are configured in Phase 2.</CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={updateFulfilment}>
                <div className="flex flex-wrap gap-6">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="pickup_enabled" defaultChecked={s.pickup_enabled} className="size-4 accent-[var(--brand)]" /> Pickup
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="delivery_enabled" defaultChecked={s.delivery_enabled} className="size-4 accent-[var(--brand)]" /> Delivery
                  </label>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field name="delivery_fee_rupees" label="Delivery fee (₹)"><Input type="number" min={0} step="1" defaultValue={s.delivery_fee_paise / 100} /></Field>
                  <Field name="reservation_ttl_minutes" label="Hold time (minutes)" hint="How long items stay reserved while the customer pays.">
                    <Input type="number" min={5} max={240} defaultValue={s.reservation_ttl_minutes} />
                  </Field>
                </div>
                <Field name="service_area" label="Delivery area"><Textarea defaultValue={s.service_area ?? ""} placeholder="e.g. Within 5 km of Andheri West" /></Field>
                <SubmitButton className="self-start">Save fulfilment</SubmitButton>
              </ActionForm>
            </CardContent>
          </Card>
        </div>

        <Card id="hours">
          <CardHeader>
            <CardTitle>Operating hours</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm action={updateHours}>
              <Field name="timezone" label="Timezone">
                <NativeSelect defaultValue={s.timezone}>
                  {TIMEZONES.map((tz) => <option key={tz}>{tz}</option>)}
                </NativeSelect>
              </Field>
              <div className="flex flex-col gap-2">
                {DAYS.map((d) => {
                  const h = hours[d] ?? { open: false, from: "10:00", to: "21:00" };
                  return (
                    <div key={d} className="grid grid-cols-[1fr_auto_auto] items-center gap-2 sm:grid-cols-[8rem_auto_auto_1fr]">
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" name={`${d}_open`} defaultChecked={h.open} className="size-4 accent-[var(--brand)]" />
                        {DAY_LABEL[d]}
                      </label>
                      <Input type="time" name={`${d}_from`} defaultValue={h.from} aria-label={`${DAY_LABEL[d]} opens`} className="w-28" />
                      <Input type="time" name={`${d}_to`} defaultValue={h.to} aria-label={`${DAY_LABEL[d]} closes`} className="w-28" />
                    </div>
                  );
                })}
              </div>
              <SubmitButton className="self-start">Save hours</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>WhatsApp</CardTitle>
            <CardDescription>Connected by BatchFlow support after Meta verification (Phase 4).</CardDescription>
          </CardHeader>
          <CardContent>
            <Badge variant={s.whatsapp_status === "production" ? "success" : "secondary"} className="capitalize">
              {s.whatsapp_status.replace("_", " ")}
            </Badge>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
