/** Mirror of public.permissions. Postgres (my_permissions + RLS) is the source of truth. */
export const PERMISSIONS = [
  "dashboard.view",
  "orders.view",
  "orders.manage",
  "kitchen.operate",
  "menu.manage",
  "inventory.manage",
  "payments.verify",
  "customers.view",
  "reports.view",
  "settings.manage",
  "team.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type MemberRole = "owner" | "staff";

export function isPermission(v: string): v is Permission {
  return (PERMISSIONS as readonly string[]).includes(v);
}
