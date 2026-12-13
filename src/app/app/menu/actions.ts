"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { authorizeTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { audit } from "@/lib/audit";
import { fromError, fromZod } from "@/lib/action-result";
import type { ActionState } from "@/lib/action-state";
import { categorySchema, productSchema } from "@/lib/validation/commerce";
import { rupeesToPaise } from "@/lib/money";

export async function saveProduct(_: ActionState, formData: FormData): Promise<ActionState> {
  let savedId: string | null = null;
  try {
    const ctx = await authorizeTenant("menu.manage");
    const parsed = productSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const { id, price_rupees, ...rest } = parsed.data;
    const row = { ...rest, price_paise: rupeesToPaise(price_rupees) };
    const supabase = await createClient(); // RLS: menu.manage on this tenant

    if (id) {
      const { data, error } = await supabase
        .from("products")
        .update(row)
        .eq("id", id)
        .eq("tenant_id", ctx.tenant.tenantId)
        .select("id");
      if (error?.code === "23505") return { ok: false, fieldErrors: { sku: ["Another product uses this SKU"] } };
      if (error) throw error;
      if (!data?.length) return { ok: false, message: "Product not found." };
      savedId = id;
    } else {
      const { data, error } = await supabase
        .from("products")
        .insert({ ...row, tenant_id: ctx.tenant.tenantId })
        .select("id")
        .single();
      if (error?.code === "23505") return { ok: false, fieldErrors: { sku: ["Another product uses this SKU"] } };
      if (error) throw error;
      savedId = data.id;
    }
    await audit({
      tenantId: ctx.tenant.tenantId, actorUserId: ctx.user.id,
      action: id ? "product.updated" : "product.created", entityType: "products", entityId: savedId,
      metadata: { status: rest.status, price_paise: row.price_paise },
    });
  } catch (e) {
    return fromError(e);
  }
  revalidatePath("/app/menu");
  redirect("/app/menu?saved=1");
}

export async function createCategory(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const ctx = await authorizeTenant("menu.manage");
    const parsed = categorySchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const supabase = await createClient();
    const { error } = await supabase.from("categories").insert({ tenant_id: ctx.tenant.tenantId, name: parsed.data.name });
    if (error?.code === "23505") return { ok: false, fieldErrors: { name: ["That category already exists"] } };
    if (error) throw error;
    revalidatePath("/app/menu");
    return { ok: true, message: "Category added." };
  } catch (e) {
    return fromError(e);
  }
}

export async function deleteCategory(formData: FormData) {
  const ctx = await authorizeTenant("menu.manage");
  const id = z.uuid().parse(formData.get("id"));
  const supabase = await createClient();
  // Products in it keep existing, uncategorised (FK on delete set null).
  await supabase.from("categories").delete().eq("id", id).eq("tenant_id", ctx.tenant.tenantId);
  revalidatePath("/app/menu");
}

export async function setProductStatus(formData: FormData) {
  const ctx = await authorizeTenant("menu.manage");
  const { id, status } = z
    .object({ id: z.uuid(), status: z.enum(["active", "paused", "archived"]) })
    .parse(Object.fromEntries(formData));
  const supabase = await createClient();
  await supabase.from("products").update({ status }).eq("id", id).eq("tenant_id", ctx.tenant.tenantId);
  await audit({ tenantId: ctx.tenant.tenantId, actorUserId: ctx.user.id, action: "product.status_changed", entityType: "products", entityId: id, metadata: { status } });
  revalidatePath("/app/menu");
}
