"use server";

import QRCode from "qrcode";
import { z } from "zod";
import { authorizeTenant } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { simulatorOrderSchema } from "@/lib/validation/commerce";
import { friendlyOrderError } from "@/lib/orders";
import { upiPayLink } from "@/lib/payments/upi";
import { simulatorEnabled } from "@/lib/simulator";
import { getTenantSettings } from "@/lib/tenant-settings";
import { submitPaymentSchema } from "@/lib/validation/payments";
import { removeProof, uploadProof } from "@/lib/payments/proofs";

export type SimulatorResult =
  | { ok: false; message: string; fieldErrors?: Record<string, string[] | undefined> }
  | {
      ok: true;
      order: {
        id: string;
        orderNumber: number;
        status: string;
        totalPaise: number;
        expiresAt: string | null;
      };
      payment: { upiId: string; payeeName: string; link: string; qrDataUrl: string } | null;
    };

export async function placeSimulatedOrder(input: unknown): Promise<SimulatorResult> {
  if (!simulatorEnabled()) return { ok: false, message: "The simulator is disabled in this environment." };
  try {
    // Tenant comes from the signed-in owner's own membership, never from the request.
    const ctx = await authorizeTenant("orders.manage");
    const parsed = simulatorOrderSchema.safeParse(input);
    if (!parsed.success) {
      const flat = parsed.error.flatten();
      return { ok: false, message: flat.formErrors[0] ?? "Please fix the highlighted fields.", fieldErrors: flat.fieldErrors };
    }
    const v = parsed.data;
    const { data: order, error } = await createAdminClient().rpc("place_order", {
      p_tenant: ctx.tenant.tenantId,
      p_idempotency_key: v.idempotency_key,
      p_customer: { phone: v.phone, name: v.name },
      p_items: v.items,
      p_method: v.method,
      p_slot_id: v.slot_id,
      p_address: v.address,
      p_notes: v.notes,
      p_source: "simulator",
    });
    if (error) return { ok: false, message: friendlyOrderError(error.message) };

    const settings = await getTenantSettings(ctx.tenant.tenantId);
    let payment = null;
    if (settings?.upi_id) {
      const link = upiPayLink({
        upiId: settings.upi_id,
        payeeName: settings.upi_payee_name ?? ctx.tenant.name,
        amountPaise: order.total_paise,
        note: `Order #${order.order_number}`,
      });
      payment = {
        upiId: settings.upi_id,
        payeeName: settings.upi_payee_name ?? ctx.tenant.name,
        link,
        qrDataUrl: await QRCode.toDataURL(link, { margin: 1, width: 220 }),
      };
    }
    return {
      ok: true,
      order: { id: order.id, orderNumber: order.order_number, status: order.status, totalPaise: order.total_paise, expiresAt: order.expires_at },
      payment,
    };
  } catch (e) {
    console.error(e);
    return { ok: false, message: e instanceof Error && e.name === "AuthorizationError" ? e.message : "Something went wrong." };
  }
}

export type PaymentSubmitResult =
  | { ok: false; message: string; fieldErrors?: Record<string, string[] | undefined> }
  | { ok: true; status: string; duplicate: boolean };

/**
 * The customer's "I've paid" reply: a UTR plus an optional screenshot. The
 * screenshot is evidence for the reviewer only and never approves anything.
 */
export async function submitSimulatedPayment(formData: FormData): Promise<PaymentSubmitResult> {
  if (!simulatorEnabled()) return { ok: false, message: "The simulator is disabled in this environment." };
  try {
    const ctx = await authorizeTenant("orders.manage");
    const parsed = submitPaymentSchema.safeParse({ order_id: formData.get("order_id"), utr: formData.get("utr") ?? "" });
    if (!parsed.success) {
      const flat = z.flattenError(parsed.error);
      return { ok: false, message: flat.fieldErrors.utr?.[0] ?? "Please check the payment details.", fieldErrors: flat.fieldErrors };
    }
    const { order_id, utr } = parsed.data;
    const tenantId = ctx.tenant.tenantId;
    const admin = createAdminClient();

    // Check the order belongs to this business before storing anything under its id.
    const { data: order } = await admin.from("orders").select("id").eq("tenant_id", tenantId).eq("id", order_id).maybeSingle();
    if (!order) return { ok: false, message: "Order not found." };

    let path: string | null = null;
    const file = formData.get("screenshot");
    if (file instanceof File && file.size > 0) {
      const up = await uploadProof(tenantId, order_id, file);
      if (!up.ok) return { ok: false, message: up.message, fieldErrors: { screenshot: [up.message] } };
      path = up.path;
    }

    const { data: sub, error } = await admin.rpc("submit_payment", {
      p_tenant: tenantId,
      p_order_id: order_id,
      p_utr: utr,
      p_screenshot_path: path,
    });
    if (error) {
      if (path) await removeProof(path);
      return { ok: false, message: friendlyOrderError(error.message) };
    }
    // A repeated message returns the earlier submission; drop the unused upload.
    if (path && sub.screenshot_path !== path) await removeProof(path);
    return { ok: true, status: "payment_review", duplicate: Boolean(sub.duplicate_of_order_id) };
  } catch (e) {
    console.error(e);
    return { ok: false, message: e instanceof Error && e.name === "AuthorizationError" ? e.message : "Something went wrong." };
  }
}
