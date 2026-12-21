import Link from "next/link";
import { Search, Users } from "lucide-react";
import { InitialsAvatar } from "@/components/app/avatar";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getTenantTimezone } from "@/lib/tenant-settings";
import { formatDateTime } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { formatPhone } from "@/lib/utils";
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
          <form className="flex w-full gap-2 sm:w-auto">
            <label htmlFor="q" className="sr-only">Search customers</label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input id="q" name="q" defaultValue={q} placeholder="Name or phone" className="w-full pl-9 sm:w-64" />
            </div>
            <Button variant="outline" type="submit">Search</Button>
          </form>
        }
      />
      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="px-5 py-3">Customer</th><th>Orders</th><th>Confirmed spend</th><th className="pr-5">Last order</th></tr>
            </thead>
            <tbody>
              {(customers ?? []).map((c) => {
                const s = stats.get(c.id)!;
                return (
                  <tr key={c.id} className="border-t border-border">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <InitialsAvatar label={c.name ?? c.phone} />
                        <div className="min-w-0">
                          <Link href={`/app/customers/${c.id}`} className="font-medium hover:underline underline-offset-4">{c.name ?? "—"}</Link>
                          <p className="text-xs tabular-nums text-muted-foreground">{formatPhone(c.phone)}</p>
                        </div>
                      </div>
                    </td>
                    <td className="tabular-nums">{s.count}</td>
                    <td className="font-medium tabular-nums">{formatPaise(s.valuePaise)}</td>
                    <td className="pr-5 text-muted-foreground">{s.lastOrderAt ? formatDateTime(s.lastOrderAt, tz) : "—"}</td>
                  </tr>
                );
              })}
              {!customers?.length ? (
                <tr>
                  <td colSpan={4} className="px-5 py-16 text-center">
                    <span className="mx-auto grid size-11 place-items-center rounded-2xl border border-border bg-tint/[0.04] text-muted-foreground"><Users className="size-5" aria-hidden /></span>
                    <p className="mt-3 font-medium">No customers yet</p>
                    <p className="mt-1 text-sm text-muted-foreground">They appear here after their first order.</p>
                  </td>
                </tr>
              ) : null}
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
