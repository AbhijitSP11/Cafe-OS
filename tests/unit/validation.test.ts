import { describe, expect, it } from "vitest";
import { activationReadiness, canActivate, createTenantSchema, slugify } from "@/lib/validation/onboarding";
import { fulfilmentSchema, parseHoursForm, paymentsSchema, profileSchema } from "@/lib/validation/settings";
import { safeNext } from "@/lib/safe-redirect";
import { todayInTimezone } from "@/lib/dates";

describe("onboarding", () => {
  it("slugifies business names", () => {
    expect(slugify("JKT's Panwich")).toBe("jkts-panwich");
    expect(slugify("  Café  Délice!! ")).toBe("cafe-delice");
  });

  it("generates a slug when blank and lowercases owner email", () => {
    const r = createTenantSchema.parse({ name: "JKT's Panwich", owner_name: "JK", owner_email: "Owner@Example.com" });
    expect(r.slug).toBe("jkts-panwich");
    expect(r.owner_email).toBe("owner@example.com");
  });

  it("rejects bad slugs", () => {
    const r = createTenantSchema.safeParse({ name: "X Y", slug: "-bad-", owner_name: "JK", owner_email: "a@b.co" });
    expect(r.success).toBe(false);
  });

  const base = {
    hasActiveOwner: true, upiId: "shop@okaxis", pickupEnabled: true, deliveryEnabled: false,
    hasOperatingHours: true, activeProducts: 0, whatsappStatus: "not_connected" as const,
  };

  it("WhatsApp and products don't block activation but are reported as not done", () => {
    const items = activationReadiness(base);
    expect(canActivate(items)).toBe(true);
    expect(items.find((i) => i.key === "whatsapp")?.done).toBe(false);
  });

  it("missing UPI or owner blocks activation", () => {
    expect(canActivate(activationReadiness({ ...base, upiId: null }))).toBe(false);
    expect(canActivate(activationReadiness({ ...base, hasActiveOwner: false }))).toBe(false);
  });
});

describe("settings validation", () => {
  it("accepts valid UPI IDs and rejects others", () => {
    expect(paymentsSchema.safeParse({ upi_id: "jkt.panwich@okicici", upi_payee_name: "JKT" }).success).toBe(true);
    expect(paymentsSchema.safeParse({ upi_id: "not a upi", upi_payee_name: "JKT" }).success).toBe(false);
  });

  it("requires pickup or delivery", () => {
    const r = fulfilmentSchema.safeParse({ delivery_fee_rupees: "0", reservation_ttl_minutes: "15" });
    expect(r.success).toBe(false);
    const ok = fulfilmentSchema.parse({ pickup_enabled: "on", delivery_fee_rupees: "30", reservation_ttl_minutes: "15" });
    expect(ok).toMatchObject({ pickup_enabled: true, delivery_enabled: false, delivery_fee_rupees: 30 });
  });

  it("normalises phone numbers and rejects non-https logos", () => {
    const r = profileSchema.parse({
      brand_primary: "#f97316", brand_accent: "#0ea5e9", contact_phone: "+91 98765-43210", contact_email: "", logo_url: "",
    });
    expect(r.contact_phone).toBe("+919876543210");
    expect(r.contact_email).toBeNull();
    expect(
      profileSchema.safeParse({ brand_primary: "#f97316", brand_accent: "#0ea5e9", contact_phone: "", contact_email: "", logo_url: "http://x.com/a.png" }).success,
    ).toBe(false);
  });

  it("validates operating hours", () => {
    const fd = new FormData();
    fd.set("mon_open", "on"); fd.set("mon_from", "10:00"); fd.set("mon_to", "21:00");
    expect(parseHoursForm(fd).success).toBe(true);
    fd.set("mon_to", "09:00");
    expect(parseHoursForm(fd).success).toBe(false);
  });
});

describe("helpers", () => {
  it("blocks open redirects", () => {
    expect(safeNext("/app/settings")).toBe("/app/settings");
    expect(safeNext("//evil.com")).toBe("/app");
    expect(safeNext("https://evil.com")).toBe("/app");
    expect(safeNext("/\\evil.com")).toBe("/app");
  });

  it("computes today in the business timezone", () => {
    // 20:00 UTC on Dec 12 is already Dec 13 in India.
    expect(todayInTimezone("Asia/Kolkata", new Date("2026-12-12T20:00:00Z"))).toBe("2026-12-13");
  });
});

import { zonedToUtc, addDays } from "@/lib/dates";
import { upiPayLink } from "@/lib/payments/upi";
import { productSchema, simulatorOrderSchema, slotSchema } from "@/lib/validation/commerce";
import { ORDER_TRANSITIONS, TRANSITION_PERMISSION, friendlyOrderError } from "@/lib/orders";
import { summarizeOrders } from "@/lib/customers";

describe("phase 2 helpers", () => {
  it("converts business-local times to UTC", () => {
    expect(zonedToUtc("2026-12-12", "12:00", "Asia/Kolkata").toISOString()).toBe("2026-12-12T06:30:00.000Z");
    expect(zonedToUtc("2026-07-01", "09:00", "Europe/London").toISOString()).toBe("2026-07-01T08:00:00.000Z");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("builds a UPI link with a 2-decimal amount", () => {
    const link = upiPayLink({ upiId: "jkt@okaxis", payeeName: "JKT's Panwich", amountPaise: 34800, note: "Order #1001" });
    expect(link.startsWith("upi://pay?")).toBe(true);
    const params = new URLSearchParams(link.split("?")[1]);
    expect(params.get("pa")).toBe("jkt@okaxis");
    expect(params.get("am")).toBe("348.00");
    expect(params.get("cu")).toBe("INR");
  });

  it("validates products, slots and simulator orders", () => {
    expect(productSchema.parse({ name: "Panwich", price_rupees: "149", status: "active", description: "", category_id: "", sku: "", image_url: "", prep_instructions: "" }))
      .toMatchObject({ category_id: null, sku: null, price_rupees: 149 });
    expect(slotSchema.safeParse({ method: "pickup", slot_date: "2026-12-12", start_time: "13:00", end_time: "12:00", capacity: "5" }).success).toBe(false);
    const base = { idempotency_key: "sim_12345678", phone: "+91 98000 00001", name: "Asha", method: "delivery", slot_id: crypto.randomUUID(), address: "", notes: "", items: [{ product_id: crypto.randomUUID(), quantity: 1 }] };
    expect(simulatorOrderSchema.safeParse(base).success).toBe(false); // delivery needs address
    expect(simulatorOrderSchema.parse({ ...base, address: "12 MG Road" }).phone).toBe("+919800000001");
  });

  it("dashboard transitions are a subset of the allowed ones", () => {
    for (const [to] of Object.entries(TRANSITION_PERMISSION)) {
      expect(Object.values(ORDER_TRANSITIONS).some((targets) => targets.includes(to as never))).toBe(true);
    }
    expect(TRANSITION_PERMISSION.confirmed).toBeUndefined(); // payment approval is Phase 3
  });

  it("maps database errors to readable messages", () => {
    expect(friendlyOrderError("slot_unavailable: that slot is full or closed")).toMatch(/slot is full/);
    expect(friendlyOrderError("invalid_order: delivery address required")).toBe("delivery address required");
    expect(friendlyOrderError("weird")).toMatch(/Something went wrong/);
  });

  it("only counts confirmed-or-later orders as spend", () => {
    const s = summarizeOrders([
      { status: "completed", total_paise: 1000, created_at: "2026-12-01T00:00:00Z" },
      { status: "payment_pending", total_paise: 5000, created_at: "2026-12-05T00:00:00Z" },
      { status: "cancelled", total_paise: 7000, created_at: "2026-12-03T00:00:00Z" },
    ]);
    expect(s).toEqual({ count: 3, valuePaise: 1000, lastOrderAt: "2026-12-05T00:00:00Z" });
  });
});

describe("payment validation", () => {
  it("accepts 12-digit UTRs with spaces and rejects anything else", async () => {
    const { utrSchema } = await import("@/lib/validation/payments");
    expect(utrSchema.parse("4123 4567 8901")).toBe("412345678901");
    expect(utrSchema.safeParse("41234567890").success).toBe(false);
    expect(utrSchema.safeParse("41234567890a").success).toBe(false);
  });

  it("requires a known reason to reject", async () => {
    const { rejectPaymentSchema } = await import("@/lib/validation/payments");
    const id = "6f1c1b7e-2f4a-4b8e-9a51-0d7f3c2e1a90";
    expect(rejectPaymentSchema.safeParse({ submission_id: id, reason: "utr_not_found" }).success).toBe(true);
    expect(rejectPaymentSchema.safeParse({ submission_id: id }).success).toBe(false);
    expect(rejectPaymentSchema.safeParse({ submission_id: id, reason: "because" }).success).toBe(false);
  });
});

describe("report ranges", () => {
  it("resolves presets to local dates", async () => {
    const { resolveRange } = await import("@/lib/reports/range");
    expect(resolveRange("today", "2026-12-13")).toMatchObject({ from: "2026-12-13", to: "2026-12-13" });
    expect(resolveRange(undefined, "2026-12-13")).toMatchObject({ key: "7d", from: "2026-12-07" });
    expect(resolveRange("30d", "2026-03-01")).toMatchObject({ from: "2026-01-31" });
    expect(resolveRange("month", "2026-12-13")).toMatchObject({ from: "2026-12-01" });
    expect(resolveRange("bogus", "2026-12-13").key).toBe("7d");
  });

  it("writes a nightly summary from the numbers", async () => {
    const { summaryText } = await import("@/lib/reports/nightly");
    const text = summaryText("JKT", "2026-12-13", {
      from: "2026-12-13", to: "2026-12-13", timezone: "Asia/Kolkata", orders_total: 4, orders_confirmed: 2, sales_paise: 74500, avg_order_paise: 37250,
      pending_count: 1, pending_paise: 14900, completed: 0, cancelled: 1, expired: 0, fulfilment: { pickup: 2, delivery: 0 }, daily: [],
      products: [{ product_id: "p", name: "Panwich", qty: 5, sales_paise: 74500 }], batches: [{ date: "2026-12-13", product: "Panwich", capacity: 20, reserved: 1, committed: 5, status: "open" }], upcoming_slots: [],
    });
    expect(text).toContain("Confirmed sales: ₹745");
    expect(text).toContain("not counted as sales");
    expect(text).toContain("Panwich: 14 of 20");
  });
});
