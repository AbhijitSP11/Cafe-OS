"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorizeTenant } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { inviteOrFindUser } from "@/lib/services/users";
import { audit } from "@/lib/audit";
import { fromError, fromZod } from "@/lib/action-result";
import type { ActionState } from "@/lib/action-state";

const inviteSchema = z.object({
  email: z.email("Enter a valid email").transform((v) => v.toLowerCase()),
  display_name: z.string().trim().min(1, "Enter a name").max(80),
});

export async function inviteStaff(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const ctx = await authorizeTenant("team.manage");
    const parsed = inviteSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);

    const { userId, invited } = await inviteOrFindUser(parsed.data.email, { display_name: parsed.data.display_name });
    const admin = createAdminClient();
    const { error } = await admin.from("tenant_users").insert({
      tenant_id: ctx.tenant.tenantId,
      user_id: userId,
      role: "staff",
      status: "active",
      display_name: parsed.data.display_name,
      invited_by: ctx.user.id,
    });
    if (error?.code === "23505") return { ok: false, message: "That person is already on your team." };
    if (error) throw error;

    await audit({
      tenantId: ctx.tenant.tenantId,
      actorUserId: ctx.user.id,
      action: "team.staff_invited",
      entityType: "tenant_users",
      entityId: userId,
      metadata: { invited },
    });
    revalidatePath("/app/settings/team");
    return {
      ok: true,
      message: invited
        ? `Invite sent to ${parsed.data.email}.`
        : `${parsed.data.email} already had an account and now has kitchen access.`,
    };
  } catch (e) {
    return fromError(e, "Couldn't send the invite. Please try again.");
  }
}

const statusSchema = z.object({ member_id: z.uuid(), status: z.enum(["active", "disabled"]) });

export async function setStaffStatus(formData: FormData) {
  const ctx = await authorizeTenant("team.manage");
  const parsed = statusSchema.parse(Object.fromEntries(formData));
  const admin = createAdminClient();
  // Scoped to the caller's tenant and to staff only; owners can't disable themselves or other owners here.
  const { data, error } = await admin
    .from("tenant_users")
    .update({ status: parsed.status })
    .eq("id", parsed.member_id)
    .eq("tenant_id", ctx.tenant.tenantId)
    .eq("role", "staff")
    .neq("user_id", ctx.user.id)
    .select("user_id");
  if (error) throw error;
  if (data?.length) {
    await audit({
      tenantId: ctx.tenant.tenantId,
      actorUserId: ctx.user.id,
      action: parsed.status === "disabled" ? "team.staff_disabled" : "team.staff_enabled",
      entityType: "tenant_users",
      entityId: data[0].user_id,
    });
  }
  revalidatePath("/app/settings/team");
}
