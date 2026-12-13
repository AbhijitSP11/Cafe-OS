import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getTenantTimezone } from "@/lib/tenant-settings";
import { formatDateTime } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { summarizeOrders } from "@/lib/customers";

export const metadata = { title: "Customers" };

const PAGE_SIZE = 25;

export default async function CustomersPage({ searchParams }: PageProps<"/app/customers">) {
  const ctx = await requireTenant("customers.view");
  const tz = await getTenantTimezone(ctx.tenant.tenantId);
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : "";
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await createClient();

  let query = supabase
    .from("customers")
    .select("id, name, phone, preferred_method, created_at", { count: "exact" })
    .eq("tenant_id", ctx.tenant.tenantId)
    .order("created_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (q) {
    const safe = q.replace(/[%,()*\\."']/g, " ").trim();
    const digits = q.replace(/\D/g, "");
    query = query.or(`name.ilike.%${safe}%,phone.ilike.%${digits || safe}%`);
  }
  const { data: customers, count } = await query;

  const ids = (customers ?? []).map((c) => c.id);
  const { data: orders } = ids.length
    ? await supabase.from("orders").select("customer_id, status, total_paise, created_at").eq("tenant_id", ctx.tenant.tenantId).in("customer_id", ids)
    : { data: [] };
  const stats = new Map(ids.map((id) => [id, summarizeOrders((orders ?? []).filter((o) => o.customer_id === id))]));
  const pages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));

  return (
    <>
      <PageHeader
        title="Customers"
        description="Created automatically when someone places an order. One record per phone number."
        actions={
          <form className="flex gap-2">
            <label htmlFor="q" className="sr-only">Search customers</label>
            <Input id="q" name="q" defaultValue={q} placeholder="Name or phone" className="w-56" />
            <Button variant="outline" type="submit">Search</Button>
          </form>
        }
      />
      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="px-5 py-3 font-medium">Customer</th><th className="font-medium">Orders</th><th className="font-medium">Confirmed spend</th><th className="pr-5 font-medium">Last order</th></tr>
            </thead>
            <tbody>
              {(customers ?? []).map((c) => {
                const s = stats.get(c.id)!;
                return (
                  <tr key={c.id} className="border-t border-border hover:bg-accent/40">
                    <td className="px-5 py-3">
                      <Link href={`/app/customers/${c.id}`} className="font-medium hover:underline">{c.name ?? "—"}</Link>
                      <p className="text-xs text-muted-foreground">{c.phone}</p>
                    </td>
                    <td className="tabular-nums">{s.count}</td>
                    <td className="tabular-nums">{formatPaise(s.valuePaise)}</td>
                    <td className="pr-5 text-muted-foreground">{s.lastOrderAt ? formatDateTime(s.lastOrderAt, tz) : "—"}</td>
                  </tr>
                );
              })}
              {!customers?.length ? <tr><td colSpan={4} className="p-10 text-center text-muted-foreground">No customers yet.</td></tr> : null}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {pages > 1 ? (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          {page > 1 ? <Button asChild variant="outline" size="sm"><Link href={`/app/customers?page=${page - 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}>Previous</Link></Button> : null}
          <span className="text-muted-foreground">Page {page} of {pages}</span>
          {page < pages ? <Button asChild variant="outline" size="sm"><Link href={`/app/customers?page=${page + 1}${q ? `&q=${encodeURIComponent(q)}` : ""}`}>Next</Link></Button> : null}
        </div>
      ) : null}
    </>
  );
}
