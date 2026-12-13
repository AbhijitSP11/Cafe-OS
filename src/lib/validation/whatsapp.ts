import { z } from "zod";

const digits = (label: string) => z.string().trim().regex(/^[0-9]{5,30}$/, `${label} is the numeric id from Meta's WhatsApp Manager.`);

export const whatsappAccountSchema = z.object({
  tenant_id: z.uuid(),
  phone_number_id: digits("Phone number ID"),
  waba_id: z.union([z.literal(""), digits("Business account ID")]).optional().transform((v) => v || null),
  display_phone: z.string().trim().max(30).optional().transform((v) => v || null),
  status: z.enum(["pending", "test", "production", "disabled"]),
  order_update_template: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || null)
    .pipe(z.string().regex(/^[a-z0-9_]{1,512}$/, "Template names use lowercase letters, digits and _.").nullable()),
  template_language: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/, "Use a language code like en or en_US.").default("en"),
  // Write-only: blank keeps the stored token.
  access_token: z.string().trim().max(1000).optional().transform((v) => v || null),
});
