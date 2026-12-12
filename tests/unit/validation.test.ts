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
