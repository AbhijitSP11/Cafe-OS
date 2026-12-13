import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, todayInTimezone } from "@/lib/dates";

export type CatalogSlot = { id: string; method: "pickup" | "delivery"; startsAt: string; endsAt: string; left: number };
export type CatalogProduct = { productId: string; name: string; description: string | null; pricePaise: number; left: number; open: boolean };
export type CatalogDay = { date: string; slots: CatalogSlot[]; products: CatalogProduct[] };

/**
 * What a customer can order over the next `days` days: open batches and open
 * slots with their remaining capacity. Display only; place_order re-checks
 * everything atomically.
 */
export async function loadCatalog(db: SupabaseClient, tenantId: string, timezone: string, days = 7): Promise<CatalogDay[]> {
  const today = todayInTimezone(timezone);
  const until = addDays(today, days - 1);
  const now = new Date().toISOString();
  const [{ data: batches, error: be }, { data: slots, error: se }] = await Promise.all([
    db
      .from("inventory_batches")
      .select("id, batch_date, total_capacity, reserved_qty, committed_qty, cutoff_at, status, products!inner ( id, name, description, price_paise, status, sort_order )")
      .eq("tenant_id", tenantId)
      .gte("batch_date", today)
      .lte("batch_date", until),
    db
      .from("fulfilment_slots")
      .select("id, method, slot_date, starts_at, ends_at, capacity, reserved_count, committed_count, cutoff_at, status")
      .eq("tenant_id", tenantId)
      .gte("slot_date", today)
      .lte("slot_date", until)
      .eq("status", "open")
      .gt("ends_at", now)
      .order("starts_at"),
  ]);
  if (be) throw new Error(be.message);
  if (se) throw new Error(se.message);

  const out: CatalogDay[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    const daySlots = (slots ?? [])
      .filter((s) => s.slot_date === date && (!s.cutoff_at || s.cutoff_at > now))
      .map((s) => ({
        id: s.id as string,
        method: s.method as "pickup" | "delivery",
        startsAt: s.starts_at as string,
        endsAt: s.ends_at as string,
        left: s.capacity - s.reserved_count - s.committed_count,
      }));
    const products = (batches ?? [])
      .filter((b) => b.batch_date === date)
      .map((b) => {
        const p = (Array.isArray(b.products) ? b.products[0] : b.products) as {
          id: string; name: string; description: string | null; price_paise: number; status: string; sort_order: number;
        };
        const open = p.status === "active" && b.status === "open" && (!b.cutoff_at || b.cutoff_at > now);
        return {
          sort: p.sort_order ?? 0,
          productId: p.id, name: p.name, description: p.description, pricePaise: p.price_paise,
          left: open ? b.total_capacity - b.reserved_qty - b.committed_qty : 0, open,
        };
      })
      .filter((p) => p.open || p.left === 0)
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
      .map((p) => ({ productId: p.productId, name: p.name, description: p.description, pricePaise: p.pricePaise, left: p.left, open: p.open }));
    if (daySlots.length || products.length) out.push({ date, slots: daySlots, products });
  }
  return out;
}
