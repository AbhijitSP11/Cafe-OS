"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorizeTenant } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { fromError } from "@/lib/action-result";
import type { ActionState } from "@/lib/action-state";
import { CANCEL_REASONS, ORDER_STATUSES, TRANSITION_PERMISSION, friendlyOrderError } from "@/lib/orders";

const schema = z.object({
  order_id: z.uuid(),
  to: z.enum(ORDER_STATUSES),
  reason: z.enum(CANCEL_REASONS.map((r) => r.value) as [string, ...string[]]).optional(),
});

/**
 * Move an order to a new status. The app checks the role's permission for
 * the target status; transition_order then validates the move against the
 * allowed-transition table and applies stock side effects atomically.
 */
export async function changeOrderStatus(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const parsed = schema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { ok: false, message: "Invalid request." };
    const { order_id, to, reason } = parsed.data;

    const permission = TRANSITION_PERMISSION[to];
    if (!permission) return { ok: false, message: "That status can't be set from the dashboard." };
    const ctx = await authorizeTenant(permission);
    if (to === "cancelled" && !reason) return { ok: false, message: "Pick a cancellation reason." };

    const { error } = await createAdminClient().rpc("transition_order", {
      p_tenant: ctx.tenant.tenantId,
      p_order_id: order_id,
      p_to: to,
      p_actor_type: ctx.role === "owner" ? "owner" : "staff",
      p_actor_user: ctx.user.id,
      p_note: to === "cancelled" ? reason : null,
    });
    if (error) return { ok: false, message: friendlyOrderError(error.message) };

    await audit({ tenantId: ctx.tenant.tenantId, actorUserId: ctx.user.id, action: `order.${to}`, entityType: "orders", entityId: order_id, metadata: reason ? { reason } : {} });
    revalidatePath("/app/orders");
    revalidatePath(`/app/orders/${order_id}`);
    revalidatePath("/app/kitchen");
    return { ok: true, message: "Order updated." };
  } catch (e) {
    return fromError(e);
  }
}
