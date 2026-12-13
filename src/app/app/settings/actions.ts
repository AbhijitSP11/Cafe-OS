"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorizeTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { audit } from "@/lib/audit";
import { fromError, fromZod } from "@/lib/action-result";
import type { ActionState } from "@/lib/action-state";
import {
  TIMEZONES,
  fulfilmentSchema,
  parseHoursForm,
  paymentsSchema,
  profileSchema,
} from "@/lib/validation/settings";

/**
 * Update the caller's own tenant settings. The tenant id comes from the
 * server-resolved context, and the update runs as the user so RLS
 * (settings.manage) is enforced a second time in Postgres.
 */
async function saveSettings(action: string, patch: Record<string, unknown>): Promise<ActionState> {
  const ctx = await authorizeTenant("settings.manage");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tenant_settings")
    .update(patch)
    .eq("tenant_id", ctx.tenant.tenantId)
    .select("tenant_id");
  if (error) throw error;
  if (!data?.length) return { ok: false, message: "You don't have permission to change these settings." };
  await audit({
    tenantId: ctx.tenant.tenantId,
    actorUserId: ctx.user.id,
    action,
    entityType: "tenant_settings",
    entityId: ctx.tenant.tenantId,
    metadata: { fields: Object.keys(patch) },
  });
  revalidatePath("/app", "layout");
  return { ok: true, message: "Saved." };
}

export async function updateProfile(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const parsed = profileSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    return await saveSettings("settings.profile_updated", parsed.data);
  } catch (e) {
    return fromError(e);
  }
}

export async function updatePayments(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const parsed = paymentsSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    return await saveSettings("settings.upi_updated", parsed.data);
  } catch (e) {
    return fromError(e);
  }
}

export async function updateFulfilment(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const parsed = fulfilmentSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const { delivery_fee_rupees, ...rest } = parsed.data;
    return await saveSettings("settings.fulfilment_updated", {
      ...rest,
      delivery_fee_paise: Math.round(delivery_fee_rupees * 100),
    });
  } catch (e) {
    return fromError(e);
  }
}

export async function updateHours(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const tz = z.enum(TIMEZONES).safeParse(formData.get("timezone"));
    if (!tz.success) return { ok: false, fieldErrors: { timezone: ["Pick a timezone"] } };
    const parsed = parseHoursForm(formData);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { ok: false, message: `${String(issue.path[0]).toUpperCase()}: ${issue.message}` };
    }
    return await saveSettings("settings.hours_updated", { operating_hours: parsed.data, timezone: tz.data });
  } catch (e) {
    return fromError(e);
  }
}
