"use server";

import QRCode from "qrcode";
import { authorizeTenant } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { simulatorOrderSchema } from "@/lib/validation/commerce";
import { friendlyOrderError } from "@/lib/orders";
import { upiPayLink } from "@/lib/payments/upi";
import { simulatorEnabled } from "@/lib/simulator";
import { getTenantSettings } from "@/lib/tenant-settings";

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
