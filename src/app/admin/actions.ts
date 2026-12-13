"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorizePlatformAdmin } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { inviteOrFindUser } from "@/lib/services/users";
import { audit } from "@/lib/audit";
import { fromError, fromZod } from "@/lib/action-result";
import type { ActionState } from "@/lib/action-state";
import { activationReadiness, canActivate, createTenantSchema } from "@/lib/validation/onboarding";
import { getTenantReadinessInput } from "./queries";
import { whatsappAccountSchema } from "@/lib/validation/whatsapp";
import { encryptToken } from "@/lib/whatsapp/crypto";
import { planSchema, platformSettingsSchema, subscriptionSchema } from "@/lib/validation/platform";
import { rupeesToPaise } from "@/lib/money";

export async function createTenant(_: ActionState, formData: FormData): Promise<ActionState> {
  let tenantId: string | null = null;
  const admin = createAdminClient();
  try {
    const actor = await authorizePlatformAdmin();
    const parsed = createTenantSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const v = parsed.data;

    const { data: tenant, error } = await admin
      .from("tenants")
      .insert({ name: v.name, slug: v.slug, status: "onboarding", created_by: actor.id })
      .select("id")
      .single();
    if (error?.code === "23505") return { ok: false, fieldErrors: { slug: ["That slug is taken"] } };
    if (error) throw error;
    tenantId = tenant.id;

    const { error: settingsError } = await admin.from("tenant_settings").insert({
      tenant_id: tenant.id,
      owner_name: v.owner_name,
      category: v.category || null,
      description: v.description || null,
      contact_phone: v.contact_phone || null,
      contact_email: v.owner_email,
      address: v.address || null,
    });
    if (settingsError) throw settingsError;

    const { userId, invited } = await inviteOrFindUser(v.owner_email, { display_name: v.owner_name });
    const { error: memberError } = await admin.from("tenant_users").insert({
      tenant_id: tenant.id,
      user_id: userId,
      role: "owner",
      status: "active",
      display_name: v.owner_name,
      invited_by: actor.id,
    });
    if (memberError) throw memberError;

    await audit({
      tenantId: tenant.id,
      actorUserId: actor.id,
      action: "tenant.created",
      entityType: "tenants",
      entityId: tenant.id,
      metadata: { slug: v.slug, owner_invited: invited },
    });
  } catch (e) {
    // Compensate: don't leave a half-created tenant behind.
    if (tenantId) await admin.from("tenants").delete().eq("id", tenantId);
    return fromError(e, "Couldn't create the business. Nothing was saved.");
  }
  revalidatePath("/admin/businesses");
  redirect(`/admin/businesses/${tenantId}?created=1`);
}

const statusSchema = z.object({
  tenant_id: z.uuid(),
  action: z.enum(["activate", "suspend", "reactivate"]),
});

export async function changeTenantStatus(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await authorizePlatformAdmin();
    const parsed = statusSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { ok: false, message: "Invalid request." };
    const { tenant_id, action } = parsed.data;
    const admin = createAdminClient();

    const { data: tenant } = await admin.from("tenants").select("status").eq("id", tenant_id).single();
    if (!tenant) return { ok: false, message: "Business not found." };

    // Server-validated transitions only.
    const allowed: Record<string, string[]> = {
      activate: ["onboarding"],
      suspend: ["onboarding", "active"],
      reactivate: ["suspended"],
    };
    if (!allowed[action].includes(tenant.status)) {
      return { ok: false, message: `Can't ${action} a business that is ${tenant.status}.` };
    }

    if (action === "activate" || action === "reactivate") {
      const readiness = activationReadiness(await getTenantReadinessInput(tenant_id));
      if (!canActivate(readiness)) {
        return { ok: false, message: "Finish the required setup steps before activating." };
      }
    }

    const next = action === "suspend" ? "suspended" : "active";
    const { error } = await admin
      .from("tenants")
      .update({ status: next, ...(next === "active" ? { activated_at: new Date().toISOString() } : {}) })
      .eq("id", tenant_id)
      .eq("status", tenant.status); // optimistic guard against concurrent changes
    if (error) throw error;

    await audit({
      tenantId: tenant_id,
      actorUserId: actor.id,
      action: `tenant.${action}d`,
      entityType: "tenants",
      entityId: tenant_id,
      metadata: { from: tenant.status, to: next },
    });
    revalidatePath(`/admin/businesses/${tenant_id}`);
    revalidatePath("/admin/businesses");
    return { ok: true, message: `Business is now ${next}.` };
  } catch (e) {
    return fromError(e);
  }
}

/**
 * Connect (or update) a business's WhatsApp number. The access token is
 * encrypted before storage and never sent back to the browser.
 */
export async function saveWhatsappAccount(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await authorizePlatformAdmin();
    const parsed = whatsappAccountSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const v = parsed.data;
    const admin = createAdminClient();

    let cipher: string | undefined;
    if (v.access_token) {
      if (!process.env.WHATSAPP_TOKEN_KEY) {
        return { ok: false, fieldErrors: { access_token: ["Set WHATSAPP_TOKEN_KEY on the server before storing tokens, or use the platform WHATSAPP_ACCESS_TOKEN."] } };
      }
      cipher = encryptToken(v.access_token);
    }
    const { error } = await admin.from("whatsapp_accounts").upsert({
      tenant_id: v.tenant_id,
      phone_number_id: v.phone_number_id,
      waba_id: v.waba_id,
      display_phone: v.display_phone,
      status: v.status,
      order_update_template: v.order_update_template,
      template_language: v.template_language,
      ...(cipher ? { access_token_cipher: cipher } : {}),
    });
    if (error?.code === "23505") return { ok: false, fieldErrors: { phone_number_id: ["That number is already connected to another business."] } };
    if (error) throw error;

    await admin
      .from("tenant_settings")
      .update({ whatsapp_status: v.status === "disabled" ? "not_connected" : v.status })
      .eq("tenant_id", v.tenant_id);
    await audit({
      tenantId: v.tenant_id,
      actorUserId: actor.id,
      action: "whatsapp.account_saved",
      entityType: "whatsapp_accounts",
      entityId: v.tenant_id,
      metadata: { status: v.status, phone_number_id: v.phone_number_id, token_updated: Boolean(cipher) },
    });
    revalidatePath(`/admin/businesses/${v.tenant_id}`);
    return { ok: true, message: "WhatsApp settings saved." };
  } catch (e) {
    return fromError(e);
  }
}

/** Record a business's plan and billing status (billing itself is manual for the MVP). */
export async function saveSubscription(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await authorizePlatformAdmin();
    const parsed = subscriptionSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const v = parsed.data;
    const admin = createAdminClient();

    const { data: plan } = await admin.from("plans").select("code").eq("code", v.plan_code).maybeSingle();
    if (!plan) return { ok: false, fieldErrors: { plan_code: ["That plan doesn't exist."] } };

    const { data: before } = await admin.from("subscriptions").select("plan_code, status").eq("tenant_id", v.tenant_id).maybeSingle();
    const { error } = await admin.from("subscriptions").upsert({
      tenant_id: v.tenant_id,
      plan_code: v.plan_code,
      status: v.status,
      trial_ends_at: v.trial_ends_at,
      current_period_start: v.current_period_start,
      current_period_end: v.current_period_end,
      billing_note: v.billing_note,
      updated_by: actor.id,
    });
    if (error) throw error;

    await audit({
      tenantId: v.tenant_id,
      actorUserId: actor.id,
      action: "subscription.updated",
      entityType: "subscriptions",
      entityId: v.tenant_id,
      metadata: { from: before ?? null, to: { plan_code: v.plan_code, status: v.status, period_end: v.current_period_end } },
    });
    revalidatePath(`/admin/businesses/${v.tenant_id}`);
    revalidatePath("/admin/subscriptions");
    return { ok: true, message: "Subscription saved." };
  } catch (e) {
    return fromError(e);
  }
}

export async function savePlan(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await authorizePlatformAdmin();
    const parsed = planSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const v = parsed.data;
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("plans")
      .update({
        name: v.name,
        price_paise: rupeesToPaise(v.price_rupees),
        orders_per_month: v.orders_per_month,
        staff_seats: v.staff_seats,
        description: v.description,
        is_active: v.is_active,
      })
      .eq("code", v.code)
      .select("code");
    if (error) throw error;
    if (!data?.length) return { ok: false, message: "Plan not found." };
    await audit({ tenantId: null, actorUserId: actor.id, action: "plan.updated", entityType: "plans", entityId: v.code, metadata: { price_paise: rupeesToPaise(v.price_rupees) } });
    revalidatePath("/admin/subscriptions");
    return { ok: true, message: `${v.name} saved.` };
  } catch (e) {
    return fromError(e);
  }
}

export async function savePlatformSettings(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await authorizePlatformAdmin();
    const parsed = platformSettingsSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const admin = createAdminClient();
    const { data: plan } = await admin.from("plans").select("code").eq("code", parsed.data.default_plan_code).eq("is_active", true).maybeSingle();
    if (!plan) return { ok: false, fieldErrors: { default_plan_code: ["Choose an active plan."] } };
    const { error } = await admin.from("platform_settings").update(parsed.data).eq("id", true);
    if (error) throw error;
    await audit({ tenantId: null, actorUserId: actor.id, action: "platform_settings.updated", entityType: "platform_settings", entityId: null, metadata: {} });
    revalidatePath("/admin/settings");
    return { ok: true, message: "Platform settings saved." };
  } catch (e) {
    return fromError(e);
  }
}
