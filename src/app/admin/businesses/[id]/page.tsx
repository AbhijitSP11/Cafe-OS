import { notFound } from "next/navigation";
import { z } from "zod";
import { CheckCircle2, Circle, AlertTriangle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ActionForm, SubmitButton } from "@/components/app/action-form";
import { PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { activationReadiness, canActivate } from "@/lib/validation/onboarding";
import { Input, NativeSelect } from "@/components/ui/input";
import { Field } from "@/components/app/action-form";
import { changeTenantStatus, saveSubscription, saveWhatsappAccount } from "../../actions";
import { SUBSCRIPTION_STATUSES, subscriptionStatusLabel } from "@/lib/validation/platform";
import { Textarea } from "@/components/ui/input";
import { getTenantReadinessInput } from "../../queries";

export const metadata = { title: "Business" };

export default async function BusinessDetailPage({ params, searchParams }: PageProps<"/admin/businesses/[id]">) {
  await requirePlatformAdmin();
  const { id } = await params;
  const { created } = await searchParams;
  if (!z.uuid().safeParse(id).success) notFound();

  const supabase = await createClient();
  const [{ data: tenant }, { data: settings }, { data: members }, { data: events }] = await Promise.all([
    supabase.from("tenants").select("*").eq("id", id).maybeSingle(),
    supabase.from("tenant_settings").select("*").eq("tenant_id", id).maybeSingle(),
    supabase.from("tenant_users").select("id, role, status, display_name").eq("tenant_id", id),
    supabase.from("audit_logs").select("id, action, created_at").eq("tenant_id", id).order("created_at", { ascending: false }).limit(10),
  ]);
  const { data: wa } = await supabase
    .from("whatsapp_accounts")
    .select("phone_number_id, waba_id, display_phone, status, order_update_template, template_language, updated_at")
    .eq("tenant_id", id)
    .maybeSingle();
  if (!tenant) notFound();
  const [{ data: sub }, { data: plans }] = await Promise.all([
    supabase.from("subscriptions").select("*").eq("tenant_id", id).maybeSingle(),
    supabase.from("plans").select("code, name, price_paise, is_active").order("sort"),
  ]);

  const readiness = activationReadiness(await getTenantReadinessInput(id));
  const ready = canActivate(readiness);

  return (
    <>
      <PageHeader title={tenant.name} description={`${tenant.slug} · tenant ${tenant.id}`} />
      {created ? (
        <p role="status" className="mb-4 rounded-md border border-success/30 bg-success/10 p-3 text-sm text-success">
          Business created and owner invited.
        </p>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2 *:min-w-0">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              Status <Badge variant={tenant.status === "active" ? "success" : tenant.status === "suspended" ? "destructive" : "warning"} className="capitalize">{tenant.status}</Badge>
            </CardTitle>
            <CardDescription>Required steps must be done before the business can take orders.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <ul className="flex flex-col gap-2 text-sm">
              {readiness.map((r) => (
                <li key={r.key} className="flex items-center gap-2">
                  {r.done ? (
                    <CheckCircle2 className="size-4 text-success" aria-label="Done" />
                  ) : r.blocking ? (
                    <Circle className="size-4 text-muted-foreground" aria-label="Required" />
                  ) : (
                    <AlertTriangle className="size-4 text-warning" aria-label="Recommended" />
                  )}
                  {r.label}
                  {!r.blocking && !r.done ? <span className="text-xs text-muted-foreground">(not required to activate)</span> : null}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              {tenant.status === "onboarding" ? (
                <StatusButton tenantId={id} action="activate" label="Activate business" disabled={!ready} />
              ) : null}
              {tenant.status === "suspended" ? (
                <StatusButton tenantId={id} action="reactivate" label="Reactivate" disabled={!ready} />
              ) : null}
              {tenant.status !== "suspended" ? (
                <StatusButton tenantId={id} action="suspend" label="Suspend" variant="destructive" />
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Configuration</CardTitle></CardHeader>
          <CardContent className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm">
            <span className="text-muted-foreground">Owner</span><span>{settings?.owner_name ?? "—"}</span>
            <span className="text-muted-foreground">Category</span><span>{settings?.category ?? "—"}</span>
            <span className="text-muted-foreground">Contact</span><span>{[settings?.contact_phone, settings?.contact_email].filter(Boolean).join(" · ") || "—"}</span>
            <span className="text-muted-foreground">UPI ID</span><span className="font-mono">{settings?.upi_id ?? "—"}</span>
            <span className="text-muted-foreground">WhatsApp</span><span className="capitalize">{settings?.whatsapp_status?.replace("_", " ")}</span>
            <span className="text-muted-foreground">Members</span>
            <span>{(members ?? []).map((m) => `${m.display_name ?? "—"} (${m.role}${m.status !== "active" ? `, ${m.status}` : ""})`).join(", ") || "—"}</span>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2" id="subscription">
          <CardHeader>
            <CardTitle>Subscription</CardTitle>
            <CardDescription>Billing is collected outside BatchFlow for now. Record the plan and the period the business has paid for.</CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={saveSubscription} className="grid gap-4 sm:grid-cols-3">
              <input type="hidden" name="tenant_id" value={id} />
              <Field name="plan_code" id="subscription_plan" label="Plan">
                <NativeSelect defaultValue={sub?.plan_code ?? "trial"}>
                  {(plans ?? []).filter((p) => p.is_active || p.code === sub?.plan_code).map((p) => (
                    <option key={p.code} value={p.code}>{p.name} · ₹{(p.price_paise / 100).toLocaleString("en-IN")}/mo</option>
                  ))}
                </NativeSelect>
              </Field>
              <Field name="status" id="subscription_status" label="Status">
                <NativeSelect defaultValue={sub?.status ?? "trialing"}>
                  {SUBSCRIPTION_STATUSES.map((s) => <option key={s} value={s}>{subscriptionStatusLabel[s]}</option>)}
                </NativeSelect>
              </Field>
              <Field name="trial_ends_at" label="Trial ends"><Input type="date" defaultValue={sub?.trial_ends_at ?? ""} /></Field>
              <Field name="current_period_start" label="Paid period starts"><Input type="date" defaultValue={sub?.current_period_start ?? ""} /></Field>
              <Field name="current_period_end" label="Paid period ends"><Input type="date" defaultValue={sub?.current_period_end ?? ""} /></Field>
              <Field name="billing_note" label="Billing note (optional)" hint="E.g. how and when they paid."><Textarea rows={1} defaultValue={sub?.billing_note ?? ""} /></Field>
              <div className="sm:col-span-3"><SubmitButton pendingText="Saving…">Save subscription</SubmitButton></div>
            </ActionForm>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>WhatsApp connection</CardTitle>
            <CardDescription>
              From Meta&apos;s WhatsApp Manager. Point the app&apos;s webhook at <code>/api/whatsapp/webhook</code>. The access token is stored encrypted and never shown again. Leave it blank to keep the current one or to use the platform token.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={saveWhatsappAccount} className="grid gap-4 sm:grid-cols-2">
              <input type="hidden" name="tenant_id" value={id} />
              <Field name="phone_number_id" label="Phone number ID"><Input defaultValue={wa?.phone_number_id ?? ""} inputMode="numeric" placeholder="e.g. 106540352242922" /></Field>
              <Field name="waba_id" label="WhatsApp Business account ID (optional)"><Input defaultValue={wa?.waba_id ?? ""} inputMode="numeric" /></Field>
              <Field name="display_phone" label="Display number (optional)"><Input defaultValue={wa?.display_phone ?? ""} placeholder="+91 98xxx xxxxx" /></Field>
              <Field name="status" label="Status">
                <NativeSelect defaultValue={wa?.status ?? "pending"}>
                  <option value="pending">Pending setup</option>
                  <option value="test">Test number</option>
                  <option value="production">Production (live)</option>
                  <option value="disabled">Disabled</option>
                </NativeSelect>
              </Field>
              <Field name="order_update_template" label="Order update template (optional)" hint="Approved utility template used outside the 24-hour window. Body: Your order {{1}} from {{2}} is {{3}}.">
                <Input defaultValue={wa?.order_update_template ?? ""} placeholder="order_update" />
              </Field>
              <Field name="template_language" label="Template language"><Input defaultValue={wa?.template_language ?? "en"} /></Field>
              <Field name="access_token" label="Access token" hint={wa ? "Leave blank to keep the stored token." : "System user token with whatsapp_business_messaging."} className="sm:col-span-2">
                <Input type="password" autoComplete="off" />
              </Field>
              <div className="sm:col-span-2"><SubmitButton pendingText="Saving…">Save WhatsApp settings</SubmitButton></div>
            </ActionForm>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Recent activity</CardTitle></CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-1 text-sm">
              {(events ?? []).map((e) => (
                <li key={e.id} className="flex justify-between gap-4">
                  <span className="font-mono text-xs">{e.action}</span>
                  <span className="text-muted-foreground">{new Date(e.created_at).toLocaleString("en-IN")}</span>
                </li>
              ))}
              {!events?.length ? <li className="text-muted-foreground">No activity yet.</li> : null}
            </ul>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function StatusButton({
  tenantId,
  action,
  label,
  disabled,
  variant,
}: {
  tenantId: string;
  action: "activate" | "suspend" | "reactivate";
  label: string;
  disabled?: boolean;
  variant?: "destructive";
}) {
  return (
    <ActionForm action={changeTenantStatus} className="gap-2">
      <input type="hidden" name="tenant_id" value={tenantId} />
      <input type="hidden" name="action" value={action} />
      <SubmitButton variant={variant} disabled={disabled} pendingText="Working…">{label}</SubmitButton>
    </ActionForm>
  );
}
