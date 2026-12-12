import { notFound } from "next/navigation";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getTenantSettings } from "@/lib/tenant-settings";
import { addDays, todayInTimezone } from "@/lib/dates";
import { simulatorEnabled } from "@/lib/simulator";
import { Simulator, type SimDay } from "./simulator";

export const metadata = { title: "Order simulator (dev)" };

export default async function SimulatorPage() {
  if (!simulatorEnabled()) notFound();
  const ctx = await requireTenant("orders.manage");
  const settings = await getTenantSettings(ctx.tenant.tenantId);
  const tz = settings?.timezone ?? "Asia/Kolkata";
  const today = todayInTimezone(tz);
  const until = addDays(today, 6);
  const supabase = await createClient();
  const now = new Date().toISOString();

  const [{ data: batches }, { data: slots }] = await Promise.all([
    supabase
      .from("inventory_batches")
      .select("id, batch_date, total_capacity, reserved_qty, committed_qty, cutoff_at, status, products!inner ( id, name, description, price_paise, status )")
      .eq("tenant_id", ctx.tenant.tenantId)
      .gte("batch_date", today)
      .lte("batch_date", until),
    supabase
      .from("fulfilment_slots")
      .select("id, method, slot_date, starts_at, ends_at, capacity, reserved_count, committed_count, cutoff_at, status")
      .eq("tenant_id", ctx.tenant.tenantId)
      .gte("slot_date", today)
      .lte("slot_date", until)
      .eq("status", "open")
      .gt("ends_at", now)
      .order("starts_at"),
  ]);

  const days: SimDay[] = [];
  for (let i = 0; i <= 6; i++) {
    const date = addDays(today, i);
    const daySlots = (slots ?? [])
      .filter((s) => s.slot_date === date && (!s.cutoff_at || s.cutoff_at > now))
      .map((s) => ({
        id: s.id, method: s.method as "pickup" | "delivery", startsAt: s.starts_at, endsAt: s.ends_at,
        left: s.capacity - s.reserved_count - s.committed_count,
      }));
    const products = (batches ?? [])
      .filter((b) => b.batch_date === date)
      .map((b) => {
        const p = Array.isArray(b.products) ? b.products[0] : b.products;
        const open = p.status === "active" && b.status === "open" && (!b.cutoff_at || b.cutoff_at > now);
        return {
          productId: p.id, name: p.name, description: p.description, pricePaise: p.price_paise,
          left: open ? b.total_capacity - b.reserved_qty - b.committed_qty : 0, open,
        };
      })
      .filter((p) => p.open || p.left === 0);
    if (daySlots.length || products.length) days.push({ date, slots: daySlots, products });
  }

  return (
    <>
      <PageHeader title="Order simulator" description="Walk through the customer ordering flow the way it will work on WhatsApp." />
      <Simulator
        business={{
          name: ctx.tenant.name,
          live: ctx.tenant.status === "active",
          pickup: Boolean(settings?.pickup_enabled),
          delivery: Boolean(settings?.delivery_enabled),
          deliveryFeePaise: settings?.delivery_fee_paise ?? 0,
          timezone: tz,
        }}
        days={days}
      />
    </>
  );
}
