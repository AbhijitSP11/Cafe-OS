import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export const getTenantSettings = cache(async (tenantId: string) => {
  const supabase = await createClient();
  const { data } = await supabase.from("tenant_settings").select("*").eq("tenant_id", tenantId).single();
  return data;
});

export async function getTenantTimezone(tenantId: string) {
  return (await getTenantSettings(tenantId))?.timezone ?? "Asia/Kolkata";
}
