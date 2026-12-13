import { z } from "zod";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

/** Unchecked HTML checkboxes are absent from FormData. */
const checkbox = z
  .string()
  .nullish()
  .transform((v) => v === "on" || v === "true");

export const BUSINESS_CATEGORIES = [
  "Home kitchen",
  "Cloud kitchen",
  "Home baker",
  "Café",
  "Small food business",
  "Other",
] as const;

export const profileSchema = z.object({
  owner_name: optionalText(120),
  category: optionalText(60),
  description: optionalText(2000),
  logo_url: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v))
    .pipe(z.url({ protocol: /^https$/, message: "Use an https:// image URL" }).nullable())
    .optional(),
  brand_primary: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex color like #f97316"),
  brand_accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex color like #0ea5e9"),
  contact_phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s-]/g, ""))
    .refine((v) => v === "" || /^\+?[1-9]\d{9,14}$/.test(v), "Enter a phone number with country code, e.g. +919876543210")
    .transform((v) => (v === "" ? null : v)),
  contact_email: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v))
    .pipe(z.email("Enter a valid email").nullable()),
  address: optionalText(500),
});

/** UPI VPA: handle@psp. Same rule as the database CHECK constraint. */
export const UPI_ID_RE = /^[a-zA-Z0-9._-]{2,255}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/;

export const paymentsSchema = z.object({
  upi_id: z.string().trim().regex(UPI_ID_RE, "Enter a UPI ID like yourname@okaxis"),
  upi_payee_name: z.string().trim().min(2, "Enter the name customers will see").max(120),
});

export const fulfilmentSchema = z
  .object({
    pickup_enabled: checkbox,
    delivery_enabled: checkbox,
    delivery_fee_rupees: z.coerce.number().min(0, "Can't be negative").max(10000),
    service_area: optionalText(500),
    reservation_ttl_minutes: z.coerce.number().int().min(5, "At least 5 minutes").max(240, "At most 4 hours"),
  })
  .refine((v) => v.pickup_enabled || v.delivery_enabled, {
    path: ["pickup_enabled"],
    message: "Enable pickup, delivery, or both",
  });

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];
export const DAY_LABEL: Record<Day, string> = {
  mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday",
};

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");

export const dayHoursSchema = z
  .object({ open: z.boolean(), from: time, to: time })
  .refine((d) => !d.open || d.from < d.to, { message: "Closing time must be after opening time", path: ["to"] });

export type DayHours = z.infer<typeof dayHoursSchema>;
export type OperatingHours = Partial<Record<Day, DayHours>>;

/** Parse hours from form fields named `<day>_open`, `<day>_from`, `<day>_to`. */
export function parseHoursForm(formData: FormData) {
  const hours: Record<string, unknown> = {};
  for (const d of DAYS) {
    hours[d] = {
      open: formData.get(`${d}_open`) === "on",
      from: String(formData.get(`${d}_from`) ?? "10:00"),
      to: String(formData.get(`${d}_to`) ?? "21:00"),
    };
  }
  return z.object(Object.fromEntries(DAYS.map((d) => [d, dayHoursSchema]))).safeParse(hours);
}

export const TIMEZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "America/New_York"] as const;
