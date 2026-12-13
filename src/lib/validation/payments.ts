import { z } from "zod";
import { REJECT_REASONS } from "@/lib/orders";

/** UPI UTRs are 12 digits; people often paste them with spaces. */
export const utrSchema = z
  .string()
  .transform((s) => s.replace(/\s/g, ""))
  .pipe(z.string().regex(/^[0-9]{12}$/, "A UPI reference (UTR) is 12 digits."));

export const submitPaymentSchema = z.object({
  order_id: z.uuid(),
  utr: utrSchema,
});

export const verifyPaymentSchema = z.object({ submission_id: z.uuid() });

export const rejectPaymentSchema = z.object({
  submission_id: z.uuid(),
  reason: z.enum(REJECT_REASONS.map((r) => r.value) as [string, ...string[]], { error: "Pick a reason." }),
});
