"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorizeTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { fromError, fromZod } from "@/lib/action-result";
import type { ActionState } from "@/lib/action-state";

const schema = z.object({
  id: z.uuid(),
  notes: z.string().trim().max(2000).transform((v) => v || null),
});

export async function updateCustomerNotes(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const ctx = await authorizeTenant("customers.view");
    const parsed = schema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("customers")
      .update({ notes: parsed.data.notes })
      .eq("id", parsed.data.id)
      .eq("tenant_id", ctx.tenant.tenantId)
      .select("id");
    if (error) throw error;
    if (!data?.length) return { ok: false, message: "Customer not found." };
    revalidatePath(`/app/customers/${parsed.data.id}`);
    return { ok: true, message: "Notes saved." };
  } catch (e) {
    return fromError(e);
  }
}
