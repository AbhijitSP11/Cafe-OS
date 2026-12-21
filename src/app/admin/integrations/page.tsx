import Link from "next/link";
import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { configStatus, healthProblems, platformHealth } from "@/lib/platform/queries";

export const metadata = { title: "Integrations" };

const WA_VARIANT = { production: "success", test: "info", pending: "warning", disabled: "secondary" } as const;
const ago = (iso: string | null, now: number) => {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 90) return `${s}s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};

export default async function IntegrationsPage() {
  await requirePlatformAdmin();
  const admin = createAdminClient();
  const [{ data: accounts }, { data: tenants }, { data: lastInbound }, health] = await Promise.all([
    admin.from("whatsapp_accounts").select("tenant_id, phone_number_id, display_phone, status, order_update_template, summary_template, updated_at"),
    admin.from("tenants").select("id, name").order("name"),
    admin.from("whatsapp_inbound").select("tenant_id, received_at").order("received_at", { ascending: false }).limit(500),
    platformHealth(admin),
  ]);
  const config = configStatus();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://<your-domain>";
  const acct = new Map((accounts ?? []).map((a) => [a.tenant_id, a]));
  const last = new Map<string, string>();
  for (const r of lastInbound ?? []) if (!last.has(r.tenant_id)) last.set(r.tenant_id, r.received_at);
  const problems = healthProblems(health);
  const now = new Date(health.checked_at).getTime();

  return (
    <>
      <PageHeader title="Integrations" description="Deployment configuration, the WhatsApp webhook and each business's connection." />
      <div className="grid gap-4 lg:grid-cols-2 *:min-w-0">
        <Card>
          <CardHeader>
            <CardTitle>Configuration</CardTitle>
            <CardDescription>Set in the hosting environment (see docs/deployment.md). Values are never shown here.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2 text-sm">
              {config.map((c) => (
                <li key={c.key} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2">
                    {c.set ? <CheckCircle2 className="size-4 text-success" aria-label="Set" /> : c.required ? <XCircle className="size-4 text-destructive" aria-label="Missing" /> : <CircleDashed className="size-4 text-muted-foreground" aria-label="Optional, not set" />}
                    {c.label}
                  </span>
                  <code className="text-xs text-muted-foreground">{c.key}</code>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>WhatsApp webhook</CardTitle>
              <CardDescription>Enter these in the Meta app under WhatsApp → Configuration, and subscribe to the <code>messages</code> field.</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-[7rem_1fr] gap-x-4 gap-y-2 text-sm">
              <span className="text-muted-foreground">Callback URL</span><code className="break-all">{appUrl}/api/whatsapp/webhook</code>
              <span className="text-muted-foreground">Verify token</span><span>The value of <code>WHATSAPP_VERIFY_TOKEN</code></span>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Background jobs</CardTitle>
              <CardDescription>Last job finished {ago(health.last_job_completed_at, now)}. {health.jobs_due} due now, {health.jobs_failed} retrying.</CardDescription>
            </CardHeader>
            <CardContent className="text-sm">
              {problems.length ? (
                <ul className="list-disc space-y-1 pl-5 text-warning">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
              ) : (
                <p className="text-success">Healthy.</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Card className="mt-4">
        <CardHeader><CardTitle>WhatsApp by business</CardTitle><CardDescription>Open a business to connect or change its number.</CardDescription></CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="px-5 py-2 font-medium">Business</th><th className="py-2 font-medium">Number</th><th className="py-2 font-medium">Status</th><th className="py-2 font-medium">Templates</th><th className="px-5 py-2 font-medium">Last message in</th></tr>
            </thead>
            <tbody>
              {(tenants ?? []).map((t) => {
                const a = acct.get(t.id);
                return (
                  <tr key={t.id} className="border-t border-border">
                    <td className="px-5 py-2.5"><Link href={`/admin/businesses/${t.id}`} className="font-medium hover:underline">{t.name}</Link></td>
                    <td className="py-2.5 tabular-nums">{a ? a.display_phone ?? a.phone_number_id : <span className="text-muted-foreground">—</span>}</td>
                    <td className="py-2.5">{a ? <Badge variant={WA_VARIANT[a.status as keyof typeof WA_VARIANT]} className="capitalize">{a.status}</Badge> : <Badge variant="outline">Not connected</Badge>}</td>
                    <td className="py-2.5 text-muted-foreground">{a ? [a.order_update_template && "order updates", a.summary_template && "nightly summary"].filter(Boolean).join(", ") || "none" : "—"}</td>
                    <td className="px-5 py-2.5 text-muted-foreground">{last.has(t.id) ? ago(last.get(t.id)!, now) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </>
  );
}
