"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ACTIVE_TENANT_COOKIE, getMemberships } from "@/lib/auth/context";

/** Switch the active business. Only slugs from the caller's own memberships are accepted. */
export async function switchTenant(formData: FormData) {
  const slug = String(formData.get("slug") ?? "");
  const memberships = await getMemberships();
  if (!memberships.some((m) => m.slug === slug)) redirect("/app");
  (await cookies()).set(ACTIVE_TENANT_COOKIE, slug, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 180,
  });
  redirect("/app");
}
