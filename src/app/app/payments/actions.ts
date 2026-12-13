"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { authorizeTenant } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { fromError, fromZod } from "@/lib/action-result";
import type { ActionState } from "@/lib/action-state";
import { friendlyOrderError } from "@/lib/orders";
import { rejectPaymentSchema, verifyPaymentSchema } from "@/lib/validation/payments";

function refresh(orderId?: string) {
  revalidatePath("/app/payments");
  revalidatePath("/app/orders");
  revalidatePath("/app/kitchen");
  if (orderId) revalidatePath(`/app/orders/${orderId}`);
}

/** Approve a submitted payment. verify_payment confirms the order and commits its stock. */
export async function approvePayment(_: ActionState, formData: FormData): Promise<ActionState> {
  let done: string;
  try {
    const ctx = await authorizeTenant("payments.verify");
    const parsed = verifyPaymentSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { ok: false, message: "Invalid request." };
    const { data: order, error } = await createAdminClient().rpc("verify_payment", {
      p_tenant: ctx.tenant.tenantId,
      p_submission: parsed.data.submission_id,
      p_actor_type: ctx.role === "owner" ? "owner" : "staff",
      p_actor_user: ctx.user.id,
    });
    if (error) return { ok: false, message: friendlyOrderError(error.message) };
    await audit({ tenantId: ctx.tenant.tenantId, actorUserId: ctx.user.id, action: "payment.verified", entityType: "payment_submissions", entityId: parsed.data.submission_id, metadata: { order_id: order.id } });
    refresh(order.id);
    done = `approved=${order.order_number}`;
  } catch (e) {
    return fromError(e);
  }
  // The reviewed card leaves the queue, so the result is shown on the page.
  redirect(`/app/payments?${done}`);
}

export async function rejectPayment(_: ActionState, formData: FormData): Promise<ActionState> {
  let done: string;
  try {
    const ctx = await authorizeTenant("payments.verify");
    const parsed = rejectPaymentSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const { data: order, error } = await createAdminClient().rpc("reject_payment", {
      p_tenant: ctx.tenant.tenantId,
      p_submission: parsed.data.submission_id,
      p_actor_type: ctx.role === "owner" ? "owner" : "staff",
      p_actor_user: ctx.user.id,
      p_reason: parsed.data.reason,
    });
    if (error) return { ok: false, message: friendlyOrderError(error.message) };
    await audit({ tenantId: ctx.tenant.tenantId, actorUserId: ctx.user.id, action: "payment.rejected", entityType: "payment_submissions", entityId: parsed.data.submission_id, metadata: { order_id: order.id, reason: parsed.data.reason } });
    refresh(order.id);
    done = `rejected=${order.order_number}`;
  } catch (e) {
    return fromError(e);
  }
  redirect(`/app/payments?${done}`);
}
