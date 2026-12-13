import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { OrderStatusBadge } from "@/components/app/order-status-badge";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getTenantTimezone } from "@/lib/tenant-settings";
import { formatDateTime } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { summarizeOrders } from "@/lib/customers";
import { updateCustomerNotes } from "../actions";

export const metadata = { title: "Customer" };

export default async function CustomerPage({ params }: PageProps<"/app/customers/[id]">) {
  const ctx = await requireTenant("customers.view");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const tz = await getTenantTimezone(ctx.tenant.tenantId);
  const supabase = await createClient();
  const [{ data: customer }, { data: orders }] = await Promise.all([
    supabase.from("customers").select("*").eq("id", id).eq("tenant_id", ctx.tenant.tenantId).maybeSingle(),
    supabase
      .from("orders")
      .select("id, order_number, status, total_paise, created_at, fulfilment_method")
      .eq("tenant_id", ctx.tenant.tenantId)
      .eq("customer_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  if (!customer) notFound();
  const s = summarizeOrders(orders ?? []);

  return (
    <>
      <PageHeader title={customer.name ?? customer.phone} description={customer.phone} actions={<Link href="/app/customers" className="text-sm text-muted-foreground hover:underline">← All customers</Link>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Orders" value={String(s.count)} />
        <Stat label="Confirmed spend" value={formatPaise(s.valuePaise)} />
        <Stat label="Last order" value={s.lastOrderAt ? formatDateTime(s.lastOrderAt, tz) : "—"} />
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card>
          <CardHeader><CardTitle>Order history</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <tbody>
                {(orders ?? []).map((o) => (
                  <tr key={o.id} className="border-t border-border">
                    <td className="px-5 py-3"><Link href={`/app/orders/${o.id}`} className="font-medium hover:underline">#{o.order_number}</Link></td>
                    <td className="text-muted-foreground">{formatDateTime(o.created_at, tz)}</td>
                    <td className="capitalize">{o.fulfilment_method}</td>
                    <td><OrderStatusBadge status={o.status} /></td>
                    <td className="pr-5 text-right tabular-nums">{formatPaise(o.total_paise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
        <Card className="self-start">
          <CardHeader><CardTitle className="text-base">Details</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            <dl className="grid grid-cols-[7rem_1fr] gap-y-1">
              <dt className="text-muted-foreground">Prefers</dt><dd className="capitalize">{customer.preferred_method ?? "—"}</dd>
              <dt className="text-muted-foreground">Last address</dt><dd>{customer.last_address ?? "—"}</dd>
              <dt className="text-muted-foreground">Order updates</dt><dd>{customer.service_opted_in_at ? "Opted in" : "Not opted in"}</dd>
              <dt className="text-muted-foreground">Promotions</dt><dd>{customer.marketing_opted_in_at ? "Opted in" : "Not opted in"}</dd>
            </dl>
            <ActionForm action={updateCustomerNotes}>
              <input type="hidden" name="id" value={customer.id} />
              <Field name="notes" label="Private notes"><Textarea defaultValue={customer.notes ?? ""} /></Field>
              <SubmitButton size="sm" className="self-start">Save notes</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardHeader className="pb-5">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-xl font-semibold tabular-nums">{value}</p>
      </CardHeader>
    </Card>
  );
}
