import { afterEach, describe, expect, it, vi } from "vitest";
import { monthRange, planSchema, platformSettingsSchema, subscriptionSchema } from "@/lib/validation/platform";
import { configStatus, healthProblems, type PlatformHealth } from "@/lib/platform/queries";
import { reportError } from "@/lib/monitoring";

const T = "3f1c2a4e-1111-4222-8333-444455556666";

describe("subscriptionSchema", () => {
  it("accepts a paid period and blanks", () => {
    const v = subscriptionSchema.parse({ tenant_id: T, plan_code: "starter", status: "active", current_period_start: "2027-01-01", current_period_end: "2027-01-31", trial_ends_at: "", billing_note: "" });
    expect(v).toMatchObject({ trial_ends_at: null, billing_note: null, current_period_end: "2027-01-31" });
  });
  it("needs an end date for an active plan and an end after the start", () => {
    expect(subscriptionSchema.safeParse({ tenant_id: T, plan_code: "starter", status: "active" }).success).toBe(false);
    const r = subscriptionSchema.safeParse({ tenant_id: T, plan_code: "starter", status: "trialing", current_period_start: "2027-02-01", current_period_end: "2027-01-01" });
    expect(r.success).toBe(false);
  });
});

describe("planSchema and platformSettingsSchema", () => {
  it("blank limits mean unlimited and the checkbox maps to a boolean", () => {
    expect(planSchema.parse({ code: "scale", name: "Scale", price_rupees: "4999", orders_per_month: "", staff_seats: "", is_active: "on" }))
      .toMatchObject({ price_rupees: 4999, orders_per_month: null, staff_seats: null, is_active: true });
    expect(planSchema.parse({ code: "scale", name: "Scale", price_rupees: "0" }).is_active).toBe(false);
    expect(planSchema.safeParse({ code: "scale", name: "Scale", price_rupees: "-1" }).success).toBe(false);
    expect(planSchema.safeParse({ code: "scale", name: "Scale", price_rupees: "1", orders_per_month: "0" }).success).toBe(false);
  });
  it("validates support contacts and trial length", () => {
    expect(platformSettingsSchema.safeParse({ support_email: "nope", default_trial_days: "14", default_plan_code: "trial" }).success).toBe(false);
    expect(platformSettingsSchema.safeParse({ support_email: "", support_phone: "", default_trial_days: "91", default_plan_code: "trial" }).success).toBe(false);
    expect(platformSettingsSchema.parse({ support_email: "", support_phone: "+91 98000 00000", default_trial_days: "7", default_plan_code: "trial" }))
      .toEqual({ support_email: null, support_phone: "+91 98000 00000", default_trial_days: 7, default_plan_code: "trial" });
  });
});

describe("monthRange", () => {
  const now = new Date("2027-03-15T20:00:00Z"); // 16 March IST
  it("defaults to the current IST month and spans the whole month", () => {
    expect(monthRange(undefined, now)).toMatchObject({ month: "2027-03", from: "2027-03-01", to: "2027-03-31", isCurrent: true });
    expect(monthRange("2027-02", now)).toMatchObject({ from: "2027-02-01", to: "2027-02-28", isCurrent: false });
  });
  it("ignores future or malformed months", () => {
    expect(monthRange("2027-04", now).month).toBe("2027-03");
    expect(monthRange("2027-13", now).month).toBe("2027-03");
    expect(monthRange(undefined, now).options.map((o) => o.value)).toEqual(["2027-03", "2027-02", "2027-01", "2026-12", "2026-11", "2026-10"]);
  });
  it("uses IST for the month boundary", () => {
    expect(monthRange(undefined, new Date("2027-03-31T19:00:00Z")).month).toBe("2027-04");
  });
});

describe("health and config", () => {
  const base: PlatformHealth = {
    checked_at: "", jobs_queued: 0, jobs_due: 0, jobs_running: 0, jobs_failed: 0, jobs_dead_24h: 0,
    oldest_due_seconds: 0, stuck_running: 0, last_job_completed_at: null, notifications_failed_24h: 0, inbound_failed_24h: 0,
  };
  it("flags a stalled queue, stuck jobs and failures", () => {
    expect(healthProblems(base)).toEqual([]);
    const p = healthProblems({ ...base, oldest_due_seconds: 900, stuck_running: 1, jobs_dead_24h: 2, notifications_failed_24h: 3 });
    expect(p).toHaveLength(4);
    expect(p[0]).toMatch(/15 min/);
  });
  it("reports which settings exist without returning values, and treats <placeholders> as unset", () => {
    vi.stubEnv("CRON_SECRET", "super-secret-value");
    vi.stubEnv("WHATSAPP_APP_SECRET", "<meta app secret>");
    const c = configStatus();
    expect(JSON.stringify(c)).not.toContain("super-secret-value");
    expect(c.find((x) => x.key === "CRON_SECRET")?.set).toBe(true);
    expect(c.find((x) => x.key === "WHATSAPP_APP_SECRET")?.set).toBe(false);
    vi.unstubAllEnvs();
  });
});

describe("reportError", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  it("logs one JSON line and alerts the webhook when configured", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("ERROR_WEBHOOK_URL", "https://hooks.example.com/x");
    await reportError(new Error("boom"), { where: "job", job: 7 });
    expect(JSON.parse(log.mock.calls[0][0] as string)).toMatchObject({ level: "error", message: "boom", where: "job", job: 7 });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).text).toMatch(/boom[\s\S]*where=job job=7/);
  });
  it("never throws when alerting fails, and skips non-https webhooks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn().mockRejectedValue(new Error("network"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("ERROR_WEBHOOK_URL", "https://hooks.example.com/x");
    await expect(reportError("x")).resolves.toBeUndefined();
    vi.stubEnv("ERROR_WEBHOOK_URL", "http://insecure.example.com");
    fetchMock.mockClear();
    await reportError("y");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
