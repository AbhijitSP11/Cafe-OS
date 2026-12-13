import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/** Readiness facts for one tenant. Call only after authorizing a platform admin. */
export async function getTenantReadinessInput(tenantId: string) {
  const admin = createAdminClient();
  const [{ data: s }, { data: owners }, { count }] = await Promise.all([
    admin
      .from("tenant_settings")
      .select("upi_id, pickup_enabled, delivery_enabled, operating_hours, whatsapp_status")
      .eq("tenant_id", tenantId)
      .single(),
    admin.from("tenant_users").select("user_id").eq("tenant_id", tenantId).eq("role", "owner").eq("status", "active"),
    admin.from("products").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("status", "active"),
  ]);

  let hasActiveOwner = false;
  for (const o of owners ?? []) {
    const { data } = await admin.auth.admin.getUserById(o.user_id);
    // An invited owner who hasn't accepted yet has no confirmed email.
    if (data.user?.email_confirmed_at || data.user?.last_sign_in_at) {
      hasActiveOwner = true;
      break;
    }
  }

  const hours = (s?.operating_hours ?? {}) as Record<string, { open?: boolean }>;
  return {
    hasActiveOwner,
    upiId: s?.upi_id ?? null,
    pickupEnabled: Boolean(s?.pickup_enabled),
    deliveryEnabled: Boolean(s?.delivery_enabled),
    hasOperatingHours: Object.values(hours).some((d) => d?.open),
    activeProducts: count ?? 0,
    whatsappStatus: (s?.whatsapp_status ?? "not_connected") as "not_connected" | "pending" | "test" | "production",
  };
}
