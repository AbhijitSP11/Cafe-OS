import { z } from "zod";

const optionalDate = z
  .string()
  .trim()
  .optional()
  .transform((v) => v || null)
  .pipe(z.iso.date("Use a date like 2027-01-31.").nullable());

const optionalLimit = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? Number(v) : null))
  .pipe(z.number().int("Whole numbers only.").min(1, "At least 1, or leave blank for unlimited.").max(1_000_000).nullable());

export const SUBSCRIPTION_STATUSES = ["trialing", "active", "past_due", "cancelled"] as const;
export const subscriptionStatusLabel: Record<(typeof SUBSCRIPTION_STATUSES)[number], string> = {
  trialing: "Trial",
  active: "Active",
  past_due: "Payment due",
  cancelled: "Cancelled",
};

export const subscriptionSchema = z
  .object({
    tenant_id: z.uuid(),
    plan_code: z.string().regex(/^[a-z0-9_]{2,32}$/, "Choose a plan."),
    status: z.enum(SUBSCRIPTION_STATUSES),
    trial_ends_at: optionalDate,
    current_period_start: optionalDate,
    current_period_end: optionalDate,
    billing_note: z.string().trim().max(500).optional().transform((v) => v || null),
  })
  .superRefine((v, ctx) => {
    if (v.current_period_start && v.current_period_end && v.current_period_end < v.current_period_start) {
      ctx.addIssue({ code: "custom", path: ["current_period_end"], message: "The period can't end before it starts." });
    }
    if (v.status === "active" && !v.current_period_end) {
      ctx.addIssue({ code: "custom", path: ["current_period_end"], message: "An active plan needs a period end date." });
    }
  });

export const planSchema = z.object({
  code: z.string().regex(/^[a-z0-9_]{2,32}$/),
  name: z.string().trim().min(1, "Name the plan.").max(60),
  price_rupees: z.coerce.number({ error: "Enter a price in rupees." }).min(0).max(10_00_000),
  orders_per_month: optionalLimit,
  staff_seats: optionalLimit,
  description: z.string().trim().max(300).optional().transform((v) => v || null),
  is_active: z
    .union([z.literal("on"), z.literal("")])
    .optional()
    .transform((v) => v === "on"),
});

export const platformSettingsSchema = z.object({
  support_email: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null)
    .pipe(z.email("Enter an email address.").nullable()),
  support_phone: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null)
    .pipe(z.string().regex(/^\+?[0-9 ]{8,20}$/, "Use digits, optionally starting with +.").nullable()),
  default_trial_days: z.coerce.number().int().min(0).max(90),
  default_plan_code: z.string().regex(/^[a-z0-9_]{2,32}$/),
});

/** Usage periods for /admin/usage: calendar months in IST, newest first. */
export function monthRange(month: string | undefined, now = new Date()) {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const current = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`;
  const m = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month <= current ? month : current;
  const [y, mo] = m.split("-").map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const from = `${m}-01`;
  const to = `${m}-${String(last).padStart(2, "0")}`;
  const options = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - i, 1));
    const v = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    return { value: v, label: d.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }) };
  });
  return { month: m, from, to, options, isCurrent: m === current };
}
