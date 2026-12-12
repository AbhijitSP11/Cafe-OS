import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { isPermission, type MemberRole, type Permission } from "./permissions";

export const ACTIVE_TENANT_COOKIE = "bf_tenant";

export type Membership = {
  tenantId: string;
  slug: string;
  name: string;
  status: "onboarding" | "active" | "suspended";
  role: MemberRole;
};

export type TenantContext = {
  user: User;
  tenant: Membership;
  role: MemberRole;
  permissions: ReadonlySet<Permission>;
  memberships: Membership[];
  isPlatformAdmin: boolean;
};

export class AuthorizationError extends Error {
  constructor(message = "You don't have permission to do that.") {
    super(message);
    this.name = "AuthorizationError";
  }
}

/** Verified user (getUser re-validates the JWT with Supabase Auth). */
export const getUser = cache(async (): Promise<User | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error) return null;
  return data.user;
});

export const isPlatformAdmin = cache(async (): Promise<boolean> => {
  const user = await getUser();
  if (!user) return false;
  const supabase = await createClient();
  const { data } = await supabase.from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  return Boolean(data);
});

/**
 * The caller's active memberships, read through RLS. Suspended tenants are
 * hidden by RLS, so they drop out here too.
 */
export const getMemberships = cache(async (): Promise<Membership[]> => {
  const user = await getUser();
  if (!user) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tenant_users")
    .select("role, status, tenants ( id, slug, name, status )")
    .eq("user_id", user.id)
    .eq("status", "active");
  if (error || !data) return [];
  return data.flatMap((row) => {
    const t = Array.isArray(row.tenants) ? row.tenants[0] : row.tenants;
    if (!t || t.status === "suspended") return [];
    return [{ tenantId: t.id, slug: t.slug, name: t.name, status: t.status, role: row.role as MemberRole }];
  });
});

export async function requireUser(): Promise<User> {
  const user = await getUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * Resolve the tenant for this request on the server.
 *
 * The browser may only express a *preference* (the bf_tenant cookie holds a
 * slug). It is honoured only if it matches one of the user's own active
 * memberships, which are read from the database. A tenant id sent by the
 * client is never used to scope data.
 */
export const resolveTenantContext = cache(async (): Promise<TenantContext | null> => {
  const user = await getUser();
  if (!user) return null;
  const memberships = await getMemberships();
  if (memberships.length === 0) return null;

  const preferred = (await cookies()).get(ACTIVE_TENANT_COOKIE)?.value;
  const tenant = memberships.find((m) => m.slug === preferred) ?? memberships[0];

  const supabase = await createClient();
  const { data: perms } = await supabase.rpc("my_permissions", { p_tenant: tenant.tenantId });
  const permissions = new Set<Permission>(
    ((perms as string[] | null) ?? []).filter(isPermission),
  );

  return {
    user,
    tenant,
    role: tenant.role,
    permissions,
    memberships,
    isPlatformAdmin: await isPlatformAdmin(),
  };
});

/** For pages: redirect when signed out / not a member / missing permission. */
export async function requireTenant(permission?: Permission): Promise<TenantContext> {
  const user = await requireUser();
  const ctx = await resolveTenantContext();
  if (!ctx) {
    if (await isPlatformAdmin()) redirect("/admin");
    redirect(`/no-access?u=${encodeURIComponent(user.email ?? "")}`);
  }
  if (permission && !ctx.permissions.has(permission)) redirect("/app?denied=1");
  return ctx;
}

/** For server actions: throw instead of redirecting. */
export async function authorizeTenant(permission: Permission): Promise<TenantContext> {
  const ctx = await resolveTenantContext();
  if (!ctx) throw new AuthorizationError("Please sign in to a business first.");
  if (!ctx.permissions.has(permission)) throw new AuthorizationError();
  return ctx;
}

export async function requirePlatformAdmin(): Promise<User> {
  const user = await requireUser();
  if (!(await isPlatformAdmin())) redirect("/app");
  return user;
}

export async function authorizePlatformAdmin(): Promise<User> {
  const user = await getUser();
  if (!user || !(await isPlatformAdmin())) throw new AuthorizationError();
  return user;
}
