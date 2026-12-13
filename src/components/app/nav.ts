import type { Permission } from "@/lib/auth/permissions";

export type NavItem = { href: string; label: string; icon: string; permission: Permission };

/** Primary navigation (BRD §10). Items are hidden when the role lacks the permission. */
export const TENANT_NAV: NavItem[] = [
  { href: "/app", label: "Overview", icon: "layout-dashboard", permission: "dashboard.view" },
  { href: "/app/orders", label: "Orders", icon: "receipt", permission: "orders.view" },
  { href: "/app/menu", label: "Menu", icon: "utensils", permission: "menu.manage" },
  { href: "/app/inventory", label: "Inventory", icon: "boxes", permission: "inventory.manage" },
  { href: "/app/kitchen", label: "Kitchen", icon: "chef-hat", permission: "kitchen.operate" },
  { href: "/app/customers", label: "Customers", icon: "users", permission: "customers.view" },
  { href: "/app/payments", label: "Payments", icon: "indian-rupee", permission: "payments.verify" },
  { href: "/app/reports", label: "Reports", icon: "chart-column", permission: "reports.view" },
  { href: "/app/settings", label: "Settings", icon: "settings", permission: "settings.manage" },
];

/** Shown only when the dev simulator is enabled. */
export const SIMULATOR_NAV: NavItem = { href: "/app/simulator", label: "Order simulator", icon: "message-square", permission: "orders.manage" };

export const ADMIN_NAV = [
  { href: "/admin", label: "Overview", icon: "layout-dashboard" },
  { href: "/admin/businesses", label: "Businesses", icon: "store" },
  { href: "/admin/subscriptions", label: "Subscriptions", icon: "credit-card" },
  { href: "/admin/usage", label: "Usage", icon: "activity" },
  { href: "/admin/integrations", label: "Integrations", icon: "plug" },
  { href: "/admin/settings", label: "Platform Settings", icon: "settings" },
] as const;
