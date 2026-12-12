import { z } from "zod";

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

export const PRODUCT_STATUSES = ["draft", "active", "paused", "sold_out", "archived"] as const;
export const PRODUCT_STATUS_LABEL: Record<(typeof PRODUCT_STATUSES)[number], string> = {
  draft: "Draft", active: "Active", paused: "Paused", sold_out: "Sold out", archived: "Archived",
};

export const productSchema = z.object({
  id: z.preprocess(blankToNull, z.uuid().nullable()).optional(),
  name: z.string().trim().min(1, "Enter a name").max(120),
  description: z.preprocess(blankToNull, z.string().trim().max(1000).nullable()),
  category_id: z.preprocess(blankToNull, z.uuid().nullable()),
  price_rupees: z.coerce.number({ message: "Enter a price" }).min(0, "Can't be negative").max(100000),
  sku: z.preprocess(blankToNull, z.string().trim().max(40).regex(/^[A-Za-z0-9._-]+$/, "Letters, numbers, . _ - only").nullable()),
  image_url: z.preprocess(blankToNull, z.url({ protocol: /^https$/, message: "Use an https:// image URL" }).nullable()),
  prep_instructions: z.preprocess(blankToNull, z.string().trim().max(1000).nullable()),
  status: z.enum(PRODUCT_STATUSES),
});

export const categorySchema = z.object({ name: z.string().trim().min(1, "Enter a name").max(60) });

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");
const optionalTime = z.preprocess(blankToNull, time.nullable());

export const batchSchema = z.object({
  product_id: z.uuid("Pick a product"),
  batch_date: isoDate,
  total_capacity: z.coerce.number().int("Whole units only").min(0).max(100000),
  cutoff_time: optionalTime,
});

export const capacitySchema = z.object({
  id: z.uuid(),
  capacity: z.coerce.number().int("Whole numbers only").min(0).max(100000),
});

export const slotSchema = z
  .object({
    method: z.enum(["pickup", "delivery"]),
    slot_date: isoDate,
    start_time: time,
    end_time: time,
    capacity: z.coerce.number().int("Whole numbers only").min(1, "At least 1").max(10000),
    cutoff_minutes: z.coerce.number().int().min(0).max(24 * 60).default(60),
  })
  .refine((v) => v.start_time < v.end_time, { path: ["end_time"], message: "End must be after start" });

export const simulatorOrderSchema = z
  .object({
    idempotency_key: z.string().min(8).max(200),
    phone: z
      .string()
      .trim()
      .transform((v) => v.replace(/[\s-]/g, ""))
      .pipe(z.string().regex(/^\+[1-9]\d{9,14}$/, "Use +<country code><number>, e.g. +919800000001")),
    name: z.string().trim().min(1, "Enter a name").max(120),
    method: z.enum(["pickup", "delivery"]),
    slot_id: z.uuid("Pick a slot"),
    address: z.preprocess(blankToNull, z.string().trim().max(500).nullable()),
    notes: z.preprocess(blankToNull, z.string().trim().max(500).nullable()),
    items: z
      .array(z.object({ product_id: z.uuid(), quantity: z.number().int().min(1).max(50) }))
      .min(1, "Add at least one item")
      .max(30),
  })
  .refine((v) => v.method === "pickup" || Boolean(v.address), { path: ["address"], message: "Enter a delivery address" });
