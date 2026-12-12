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
