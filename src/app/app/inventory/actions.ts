"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorizeTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { fromError, fromZod } from "@/lib/action-result";
import type { ActionState } from "@/lib/action-state";
import { batchSchema, capacitySchema, slotSchema } from "@/lib/validation/commerce";
import { getTenantTimezone } from "@/lib/tenant-settings";
import { zonedToUtc } from "@/lib/dates";
import { friendlyOrderError } from "@/lib/orders";

export async function createBatch(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const ctx = await authorizeTenant("inventory.manage");
    const parsed = batchSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const v = parsed.data;
    const tz = await getTenantTimezone(ctx.tenant.tenantId);
    const supabase = await createClient();
    const { error } = await supabase.from("inventory_batches").insert({
      tenant_id: ctx.tenant.tenantId,
      product_id: v.product_id,
      batch_date: v.batch_date,
      total_capacity: v.total_capacity,
      cutoff_at: v.cutoff_time ? zonedToUtc(v.batch_date, v.cutoff_time, tz).toISOString() : null,
    });
    if (error?.code === "23505") return { ok: false, fieldErrors: { product_id: ["That product already has a batch on this date"] } };
    if (error?.code === "23503") return { ok: false, fieldErrors: { product_id: ["Pick one of your products"] } };
    if (error) throw error;
    await audit({ tenantId: ctx.tenant.tenantId, actorUserId: ctx.user.id, action: "batch.created", entityType: "inventory_batches", metadata: { ...v } });
    revalidatePath("/app/inventory");
    return { ok: true, message: "Batch added." };
  } catch (e) {
    return fromError(e);
  }
}

/** Capacity changes go through set_batch_capacity so they can't drop below what's already held. */
export async function setBatchCapacity(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const ctx = await authorizeTenant("inventory.manage");
    const parsed = capacitySchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const { error } = await createAdminClient().rpc("set_batch_capacity", {
      p_tenant: ctx.tenant.tenantId, p_batch: parsed.data.id, p_capacity: parsed.data.capacity,
    });
    if (error) return { ok: false, message: friendlyOrderError(error.message) };
    await audit({ tenantId: ctx.tenant.tenantId, actorUserId: ctx.user.id, action: "batch.capacity_changed", entityType: "inventory_batches", entityId: parsed.data.id, metadata: { capacity: parsed.data.capacity } });
    revalidatePath("/app/inventory");
    return { ok: true, message: "Updated." };
  } catch (e) {
    return fromError(e);
  }
}

export async function setBatchStatus(formData: FormData) {
  const ctx = await authorizeTenant("inventory.manage");
  const { id, status } = z.object({ id: z.uuid(), status: z.enum(["open", "paused", "closed"]) }).parse(Object.fromEntries(formData));
  const supabase = await createClient();
  await supabase.from("inventory_batches").update({ status }).eq("id", id).eq("tenant_id", ctx.tenant.tenantId);
  await audit({ tenantId: ctx.tenant.tenantId, actorUserId: ctx.user.id, action: "batch.status_changed", entityType: "inventory_batches", entityId: id, metadata: { status } });
  revalidatePath("/app/inventory");
}

export async function createSlot(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const ctx = await authorizeTenant("inventory.manage");
    const parsed = slotSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const v = parsed.data;
    const tz = await getTenantTimezone(ctx.tenant.tenantId);
    const starts = zonedToUtc(v.slot_date, v.start_time, tz);
    const ends = zonedToUtc(v.slot_date, v.end_time, tz);
    const supabase = await createClient();
    const { error } = await supabase.from("fulfilment_slots").insert({
      tenant_id: ctx.tenant.tenantId,
      method: v.method,
      slot_date: v.slot_date,
      starts_at: starts.toISOString(),
      ends_at: ends.toISOString(),
      capacity: v.capacity,
      cutoff_at: new Date(starts.getTime() - v.cutoff_minutes * 60_000).toISOString(),
    });
    if (error) throw error;
    await audit({ tenantId: ctx.tenant.tenantId, actorUserId: ctx.user.id, action: "slot.created", entityType: "fulfilment_slots", metadata: { ...v } });
    revalidatePath("/app/inventory");
    return { ok: true, message: "Slot added." };
  } catch (e) {
    return fromError(e);
  }
}

export async function setSlotCapacity(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const ctx = await authorizeTenant("inventory.manage");
    const parsed = capacitySchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const { error } = await createAdminClient().rpc("set_slot_capacity", {
      p_tenant: ctx.tenant.tenantId, p_slot: parsed.data.id, p_capacity: parsed.data.capacity,
    });
    if (error) return { ok: false, message: friendlyOrderError(error.message) };
    revalidatePath("/app/inventory");
    return { ok: true, message: "Updated." };
  } catch (e) {
    return fromError(e);
  }
}

export async function setSlotStatus(formData: FormData) {
  const ctx = await authorizeTenant("inventory.manage");
  const { id, status } = z.object({ id: z.uuid(), status: z.enum(["open", "paused", "closed"]) }).parse(Object.fromEntries(formData));
  const supabase = await createClient();
  await supabase.from("fulfilment_slots").update({ status }).eq("id", id).eq("tenant_id", ctx.tenant.tenantId);
  revalidatePath("/app/inventory");
}
