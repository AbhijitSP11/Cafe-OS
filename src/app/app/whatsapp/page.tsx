import { CircleCheck, Hand } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ActionForm, SubmitButton } from "@/components/app/action-form";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getTenantTimezone } from "@/lib/tenant-settings";
import { formatDateTime } from "@/lib/dates";
import { simulatorEnabled } from "@/lib/simulator";
import { resumeBot } from "./actions";
import { formatPhone } from "@/lib/utils";
import { WhatsAppSandbox } from "./sandbox";

export const metadata = { title: "WhatsApp" };

const STATUS_LABEL: Record<string, string> = { not_connected: "Not connected", pending: "Setup in progress", test: "Test number", production: "Live" };
const NOTE_VARIANT: Record<string, "success" | "warning" | "destructive" | "secondary" | "info"> = {
  pending: "warning", sent: "info", delivered: "success", read: "success", failed: "destructive", skipped: "secondary",
};
const KIND_LABEL: Record<string, string> = {
  order_confirmed: "Order confirmed", payment_rejected: "Payment not verified", order_preparing: "Preparing", order_ready: "Ready",
  order_dispatched: "Out for delivery", order_completed: "Completed", order_cancelled: "Cancelled", order_expired: "Expired",
};

export default async function WhatsAppPage() {
  const ctx = await requireTenant("orders.manage");
  const tenantId = ctx.tenant.tenantId;
  const tz = await getTenantTimezone(tenantId);
  const supabase = await createClient();
  const [{ data: settings }, { data: handoffs }, { data: notes }] = await Promise.all([
    supabase.from("tenant_settings").select("whatsapp_status").eq("tenant_id", tenantId).single(),
    supabase.from("whatsapp_sessions").select("phone, handoff_at, last_inbound_at").eq("tenant_id", tenantId).eq("handoff", true).order("handoff_at", { ascending: false }),
    supabase.from("notifications").select("id, kind, phone, status, last_error, attempts, created_at, orders ( order_number )").eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(30),
  ]);
  const status = settings?.whatsapp_status ?? "not_connected";

  return (
    <>
      <PageHeader title="WhatsApp" description="Customers order from your WhatsApp number with buttons and lists. Order updates are sent automatically." />
      <div className="grid gap-6 lg:grid-cols-[1fr_26rem] *:min-w-0">
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader className="flex-row items-start justify-between gap-3">
              <div>
                <CardTitle>Connection</CardTitle>
                <CardDescription>BatchFlow support connects your number to Meta&apos;s WhatsApp Cloud API.</CardDescription>
              </div>
              <Badge variant={status === "production" ? "success" : status === "not_connected" ? "secondary" : "warning"}>{STATUS_LABEL[status] ?? status}</Badge>
            </CardHeader>
            {status !== "production" ? (
              <CardContent className="text-sm text-muted-foreground">
                Until your number is live, nothing is sent to customers. Order updates are logged below as skipped, and you can try the ordering flow in the sandbox.
              </CardContent>
            ) : null}
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Waiting for a person</CardTitle>
              <CardDescription>Customers who tapped “Talk to us”. Reply from the WhatsApp Business app, then hand them back to the bot.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {handoffs?.length ? (
                <ul>
                  {handoffs.map((h) => (
                    <li key={h.phone} className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 first:border-t-0">
                      <div className="flex items-center gap-3">
                        <Hand className="size-4 text-warning" aria-hidden />
                        <div>
                          <p className="font-medium tabular-nums">{formatPhone(h.phone)}</p>
                          <p className="text-xs text-muted-foreground">Asked {h.handoff_at ? formatDateTime(h.handoff_at, tz) : "—"}{h.last_inbound_at ? ` · last message ${formatDateTime(h.last_inbound_at, tz)}` : ""}</p>
                        </div>
                      </div>
                      <ActionForm action={resumeBot} className="gap-1">
                        <input type="hidden" name="phone" value={h.phone} />
                        <SubmitButton size="sm" variant="outline" pendingText="Resuming…">Resume bot</SubmitButton>
                      </ActionForm>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="flex items-center gap-2 px-5 pb-5 text-sm text-muted-foreground"><CircleCheck className="size-4" aria-hidden /> No one is waiting.</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Order updates sent</CardTitle>
              <CardDescription>Failed sends are retried automatically. Outside 24 hours since the customer&apos;s last message, only your approved template can be sent.</CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr><th className="px-5 py-2 font-medium">Update</th><th className="font-medium">Customer</th><th className="font-medium">Status</th><th className="px-5 font-medium">When</th></tr>
                </thead>
                <tbody>
                  {(notes ?? []).map((n) => {
                    const o = Array.isArray(n.orders) ? n.orders[0] : n.orders;
                    return (
                      <tr key={n.id} className="border-t border-border align-top">
                        <td className="px-5 py-2.5">{KIND_LABEL[n.kind] ?? n.kind}{o ? <span className="font-mono text-xs text-muted-foreground"> · #{o.order_number}</span> : null}</td>
                        <td className="py-2.5 tabular-nums">{formatPhone(n.phone)}</td>
                        <td className="py-2.5">
                          <Badge variant={NOTE_VARIANT[n.status] ?? "secondary"} className="capitalize">{n.status}</Badge>
                          {n.last_error ? <p className="mt-1 max-w-64 text-xs text-muted-foreground">{n.last_error}{n.attempts > 1 ? ` (${n.attempts} tries)` : ""}</p> : null}
                        </td>
                        <td className="px-5 py-2.5 text-muted-foreground">{formatDateTime(n.created_at, tz)}</td>
                      </tr>
                    );
                  })}
                  {!notes?.length ? <tr><td colSpan={4} className="px-5 py-8 text-center text-muted-foreground">No updates yet. They appear when WhatsApp orders move through payment and the kitchen.</td></tr> : null}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
        {simulatorEnabled() ? <div className="lg:sticky lg:top-6 lg:self-start"><WhatsAppSandbox businessName={ctx.tenant.name} /></div> : null}
      </div>
    </>
  );
}
