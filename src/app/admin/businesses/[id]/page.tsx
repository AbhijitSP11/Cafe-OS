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
import { changeTenantStatus } from "../../actions";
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
  if (!tenant) notFound();

  const readiness = activationReadiness(await getTenantReadinessInput(id));
  const ready = canActivate(readiness);

  return (
    <>
      <PageHeader title={tenant.name} description={`${tenant.slug} · tenant ${tenant.id}`} />
      {created ? (
        <p role="status" className="mb-4 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
          Business created and owner invited.
        </p>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2">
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
                    <CheckCircle2 className="size-4 text-emerald-400" aria-label="Done" />
                  ) : r.blocking ? (
                    <Circle className="size-4 text-muted-foreground" aria-label="Required" />
                  ) : (
                    <AlertTriangle className="size-4 text-amber-400" aria-label="Recommended" />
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
