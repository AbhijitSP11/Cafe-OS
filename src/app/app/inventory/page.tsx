import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { CapacityBar } from "@/components/app/capacity-bar";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getTenantTimezone } from "@/lib/tenant-settings";
import { addDays, formatDate, formatTime, todayInTimezone } from "@/lib/dates";
import { createBatch, createSlot, setBatchCapacity, setBatchStatus, setSlotCapacity, setSlotStatus } from "./actions";

export const metadata = { title: "Inventory" };

const STATUS_VARIANT = { open: "success", paused: "warning", closed: "secondary" } as const;

export default async function InventoryPage({ searchParams }: PageProps<"/app/inventory">) {
  const ctx = await requireTenant("inventory.manage");
  const tz = await getTenantTimezone(ctx.tenant.tenantId);
  const sp = await searchParams;
  const today = todayInTimezone(tz);
  const date = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : today;

  const supabase = await createClient();
  const [{ data: batches }, { data: products }, { data: slots }] = await Promise.all([
    supabase
      .from("inventory_batches")
      .select("id, product_id, total_capacity, reserved_qty, committed_qty, cutoff_at, status, products ( name, status )")
      .eq("tenant_id", ctx.tenant.tenantId)
      .eq("batch_date", date)
      .order("created_at"),
    supabase.from("products").select("id, name, status").eq("tenant_id", ctx.tenant.tenantId).in("status", ["active", "draft", "paused"]).order("name"),
    supabase
      .from("fulfilment_slots")
      .select("id, method, starts_at, ends_at, capacity, reserved_count, committed_count, cutoff_at, status")
      .eq("tenant_id", ctx.tenant.tenantId)
      .eq("slot_date", date)
      .order("starts_at"),
  ]);
  const withBatch = new Set((batches ?? []).map((b) => b.product_id));
  const available = (products ?? []).filter((p) => !withBatch.has(p.id));

  return (
    <>
      <PageHeader
        title="Inventory"
        description="Daily production batches and pickup/delivery slots. Customers can only order what's available here."
        actions={
          <div className="flex w-full items-center gap-1 sm:w-auto">
            <Button asChild variant="outline" size="icon" aria-label="Previous day"><Link href={`/app/inventory?date=${addDays(date, -1)}`}><ChevronLeft /></Link></Button>
            <form className="flex flex-1 gap-1 sm:flex-none">
              <label htmlFor="date" className="sr-only">Date</label>
              <Input id="date" type="date" name="date" defaultValue={date} className="min-w-0 flex-1 sm:w-40 sm:flex-none" />
              <Button variant="outline" type="submit">Go</Button>
            </form>
            <Button asChild variant="outline" size="icon" aria-label="Next day"><Link href={`/app/inventory?date=${addDays(date, 1)}`}><ChevronRight /></Link></Button>
          </div>
        }
      />
      <p className="mb-4 text-sm font-medium">{formatDate(date)}{date === today ? " · Today" : ""}</p>

      <div className="grid gap-6 xl:grid-cols-[1fr_20rem] *:min-w-0">
        <Card>
          <CardHeader>
            <CardTitle>Production batches</CardTitle>
            <CardDescription>Available = capacity − held for payment − confirmed.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr><th className="px-5 py-2 font-medium">Product</th><th className="font-medium">Stock</th><th className="font-medium">Cut-off</th><th className="font-medium">Capacity</th><th /></tr>
              </thead>
              <tbody>
                {(batches ?? []).map((b) => {
                  const product = Array.isArray(b.products) ? b.products[0] : b.products;
                  return (
                    <tr key={b.id} className="border-t border-border align-middle">
                      <td className="px-5 py-3">
                        <p className="font-medium">{product?.name}</p>
                        <div className="mt-1 flex gap-1">
                          <Badge variant={STATUS_VARIANT[b.status as keyof typeof STATUS_VARIANT]} className="capitalize">{b.status}</Badge>
                          {product?.status !== "active" ? <Badge variant="outline" className="capitalize">product {product?.status}</Badge> : null}
                        </div>
                      </td>
                      <td className="py-3"><CapacityBar total={b.total_capacity} reserved={b.reserved_qty} committed={b.committed_qty} /></td>
                      <td className="py-3 text-muted-foreground">{b.cutoff_at ? formatTime(b.cutoff_at, tz) : "—"}</td>
                      <td className="py-3">
                        <ActionForm action={setBatchCapacity} className="flex-row items-start gap-1">
                          <input type="hidden" name="id" value={b.id} />
                          <Input name="capacity" type="number" min={0} defaultValue={b.total_capacity} className="w-20" aria-label={`Capacity for ${product?.name}`} />
                          <SubmitButton size="sm" variant="outline" pendingText="…">Set</SubmitButton>
                        </ActionForm>
                      </td>
                      <td className="py-3 pr-5 text-right">
                        <form action={setBatchStatus}>
                          <input type="hidden" name="id" value={b.id} />
                          <input type="hidden" name="status" value={b.status === "open" ? "paused" : "open"} />
                          <Button size="sm" variant="ghost" type="submit" aria-label={`${b.status === "open" ? "Pause" : "Open"} ${product?.name ?? "batch"}`}>{b.status === "open" ? "Pause" : "Open"}</Button>
                        </form>
                      </td>
                    </tr>
                  );
                })}
                {!batches?.length ? <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">No batches for this date.</td></tr> : null}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card className="self-start">
          <CardHeader><CardTitle>Add a batch</CardTitle></CardHeader>
          <CardContent>
            {available.length ? (
              <ActionForm action={createBatch} resetOnSuccess>
                <input type="hidden" name="batch_date" value={date} />
                <Field name="product_id" label="Product">
                  <NativeSelect defaultValue="">
                    <option value="" disabled>Choose…</option>
                    {available.map((p) => <option key={p.id} value={p.id}>{p.name}{p.status !== "active" ? ` (${p.status})` : ""}</option>)}
                  </NativeSelect>
                </Field>
                <Field name="total_capacity" label="Units you'll make"><Input type="number" min={0} /></Field>
                <Field name="cutoff_time" label="Ordering cut-off (optional)" hint={`Local time (${tz}) on ${formatDate(date)}.`}><Input type="time" /></Field>
                <SubmitButton>Add batch</SubmitButton>
              </ActionForm>
            ) : (
              <p className="text-sm text-muted-foreground">Every product already has a batch on this date. <Link href="/app/menu/new" className="underline">Add a product</Link>.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Pickup and delivery slots</CardTitle>
            <CardDescription>Each slot has its own order capacity, separate from production.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr><th className="px-5 py-2 font-medium">Slot</th><th className="font-medium">Orders</th><th className="font-medium">Cut-off</th><th className="font-medium">Capacity</th><th /></tr>
              </thead>
              <tbody>
                {(slots ?? []).map((s) => (
                  <tr key={s.id} className="border-t border-border align-middle">
                    <td className="px-5 py-3">
                      <p className="font-medium">{formatTime(s.starts_at, tz)} – {formatTime(s.ends_at, tz)}</p>
                      <div className="mt-1 flex gap-1">
                        <Badge variant="secondary" className="capitalize">{s.method}</Badge>
                        <Badge variant={STATUS_VARIANT[s.status as keyof typeof STATUS_VARIANT]} className="capitalize">{s.status}</Badge>
                      </div>
                    </td>
                    <td className="py-3"><CapacityBar total={s.capacity} reserved={s.reserved_count} committed={s.committed_count} /></td>
                    <td className="py-3 text-muted-foreground">{s.cutoff_at ? formatTime(s.cutoff_at, tz) : "—"}</td>
                    <td className="py-3">
                      <ActionForm action={setSlotCapacity} className="flex-row items-start gap-1">
                        <input type="hidden" name="id" value={s.id} />
                        <Input name="capacity" type="number" min={0} defaultValue={s.capacity} className="w-20" aria-label={`Capacity for ${s.method} slot at ${formatTime(s.starts_at, tz)}`} />
                        <SubmitButton size="sm" variant="outline" pendingText="…">Set</SubmitButton>
                      </ActionForm>
                    </td>
                    <td className="py-3 pr-5 text-right">
                      <form action={setSlotStatus}>
                        <input type="hidden" name="id" value={s.id} />
                        <input type="hidden" name="status" value={s.status === "open" ? "paused" : "open"} />
                        <Button size="sm" variant="ghost" type="submit" aria-label={`${s.status === "open" ? "Pause" : "Open"} ${s.method} slot at ${formatTime(s.starts_at, tz)}`}>{s.status === "open" ? "Pause" : "Open"}</Button>
                      </form>
                    </td>
                  </tr>
                ))}
                {!slots?.length ? <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">No slots for this date.</td></tr> : null}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card className="self-start">
          <CardHeader><CardTitle>Add a slot</CardTitle></CardHeader>
          <CardContent>
            <ActionForm action={createSlot} resetOnSuccess>
              <input type="hidden" name="slot_date" value={date} />
              <Field name="method" label="Type">
                <NativeSelect defaultValue="pickup"><option value="pickup">Pickup</option><option value="delivery">Delivery</option></NativeSelect>
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field name="start_time" label="From"><Input type="time" defaultValue="12:00" /></Field>
                <Field name="end_time" label="To"><Input type="time" defaultValue="13:00" /></Field>
              </div>
              <Field name="capacity" label="Max orders"><Input type="number" min={1} defaultValue={10} /></Field>
              <Field name="cutoff_minutes" label="Stop taking orders (minutes before)"><Input type="number" min={0} defaultValue={60} /></Field>
              <SubmitButton>Add slot</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
