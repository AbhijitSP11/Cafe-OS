import { z } from "zod";

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
}

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;

export const createTenantSchema = z
  .object({
    name: z.string().trim().min(2, "Enter the business name").max(120),
    slug: z.string().trim().toLowerCase().optional().default(""),
    category: z.string().trim().max(60).optional().default(""),
    description: z.string().trim().max(2000).optional().default(""),
    owner_name: z.string().trim().min(2, "Enter the owner's name").max(120),
    owner_email: z.email("Enter a valid email").transform((v) => v.toLowerCase()),
    contact_phone: z.string().trim().optional().default(""),
    address: z.string().trim().max(500).optional().default(""),
  })
  .transform((v) => ({ ...v, slug: v.slug || slugify(v.name) }))
  .refine((v) => SLUG_RE.test(v.slug), {
    path: ["slug"],
    message: "3–48 characters: lowercase letters, numbers and hyphens",
  });

export type Readiness = { key: string; label: string; done: boolean; blocking: boolean };

/**
 * What must be true before a tenant goes live. WhatsApp is reported honestly
 * but doesn't block activation, so a business can be tested on the
 * development simulator before Meta verification completes.
 */
export function activationReadiness(input: {
  hasActiveOwner: boolean;
  upiId: string | null;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  hasOperatingHours: boolean;
  activeProducts: number;
  whatsappStatus: "not_connected" | "pending" | "test" | "production";
}): Readiness[] {
  return [
    { key: "owner", label: "Owner has accepted access", done: input.hasActiveOwner, blocking: true },
    { key: "upi", label: "UPI ID configured", done: Boolean(input.upiId), blocking: true },
    { key: "fulfilment", label: "Pickup or delivery enabled", done: input.pickupEnabled || input.deliveryEnabled, blocking: true },
    { key: "hours", label: "Operating hours set", done: input.hasOperatingHours, blocking: true },
    { key: "products", label: "At least one active product", done: input.activeProducts > 0, blocking: false },
    { key: "whatsapp", label: "WhatsApp connected for production", done: input.whatsappStatus === "production", blocking: false },
  ];
}

export function canActivate(items: Readiness[]): boolean {
  return items.every((i) => i.done || !i.blocking);
}
