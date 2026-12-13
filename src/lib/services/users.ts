import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { serverEnv } from "@/lib/env";

async function findUserIdByEmail(email: string): Promise<string | null> {
  const admin = createAdminClient();
  const target = email.toLowerCase();
  // The Admin API has no lookup by email; page through users. Fine at MVP scale.
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === target);
    if (hit) return hit.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

/**
 * Invite a user by email, or return the existing account's id if they
 * already have one. Invited users land on /reset-password to set a password.
 */
export async function inviteOrFindUser(email: string, data: Record<string, unknown> = {}) {
  const existing = await findUserIdByEmail(email);
  if (existing) return { userId: existing, invited: false };
  const admin = createAdminClient();
  const { data: res, error } = await admin.auth.admin.inviteUserByEmail(email, {
    data,
    redirectTo: `${serverEnv.appUrl}/auth/confirm?next=/reset-password`,
  });
  if (error || !res.user) throw error ?? new Error("Invite failed");
  return { userId: res.user.id, invited: true };
}
