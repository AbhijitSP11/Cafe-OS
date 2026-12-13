import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptToken } from "./crypto";
import type { Credentials } from "./cloud-api";

export type Account = {
  tenant_id: string;
  phone_number_id: string;
  status: "pending" | "test" | "production" | "disabled";
  order_update_template: string | null;
  template_language: string;
  access_token_cipher: string | null;
};

/**
 * Sending credentials for a tenant, or null while WhatsApp isn't connected.
 * The per-tenant token (encrypted) wins; WHATSAPP_ACCESS_TOKEN is a
 * platform-wide fallback for a system user that manages every number.
 */
export function credentialsFor(account: Account | null): Credentials | null {
  if (!account || account.status === "disabled") return null;
  let token: string | null = null;
  if (account.access_token_cipher) {
    try {
      token = decryptToken(account.access_token_cipher);
    } catch (e) {
      console.error("whatsapp token decrypt failed", e instanceof Error ? e.message : e);
    }
  }
  token = token ?? process.env.WHATSAPP_ACCESS_TOKEN ?? null;
  return token ? { phoneNumberId: account.phone_number_id, accessToken: token } : null;
}

export async function accountForTenant(db: SupabaseClient, tenantId: string): Promise<Account | null> {
  const { data } = await db
    .from("whatsapp_accounts")
    .select("tenant_id, phone_number_id, status, order_update_template, template_language, access_token_cipher")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  return (data as Account | null) ?? null;
}

export async function accountForPhoneNumberId(db: SupabaseClient, phoneNumberId: string): Promise<Account | null> {
  const { data } = await db
    .from("whatsapp_accounts")
    .select("tenant_id, phone_number_id, status, order_update_template, template_language, access_token_cipher")
    .eq("phone_number_id", phoneNumberId)
    .maybeSingle();
  return (data as Account | null) ?? null;
}
