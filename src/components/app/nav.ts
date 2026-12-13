import type { Permission } from "@/lib/auth/permissions";

export type NavItem = { href: string; label: string; icon: string; permission: Permission; group?: string };

/** Primary navigation (BRD §10). Items are hidden when the role lacks the permission. */
export const TENANT_NAV: NavItem[] = [
  { href: "/app", group: "Operations", label: "Overview", icon: "layout-dashboard", permission: "dashboard.view" },
  { href: "/app/orders", group: "Operations", label: "Orders", icon: "receipt", permission: "orders.view" },
  { href: "/app/kitchen", group: "Operations", label: "Kitchen", icon: "chef-hat", permission: "kitchen.operate" },
  { href: "/app/payments", group: "Operations", label: "Payments", icon: "indian-rupee", permission: "payments.verify" },
  { href: "/app/menu", group: "Catalog", label: "Menu", icon: "utensils", permission: "menu.manage" },
  { href: "/app/inventory", group: "Catalog", label: "Inventory", icon: "boxes", permission: "inventory.manage" },
  { href: "/app/customers", group: "Insights", label: "Customers", icon: "users", permission: "customers.view" },
  { href: "/app/reports", group: "Insights", label: "Reports", icon: "chart-column", permission: "reports.view" },
  { href: "/app/whatsapp", group: "Workspace", label: "WhatsApp", icon: "message-circle", permission: "orders.manage" },
  { href: "/app/settings", group: "Workspace", label: "Settings", icon: "settings", permission: "settings.manage" },
];

/** Shown only when the dev simulator is enabled. */
export const SIMULATOR_NAV: NavItem = { href: "/app/simulator", group: "Developer", label: "Order simulator", icon: "message-square", permission: "orders.manage" };

export const ADMIN_NAV = [
  { href: "/admin", group: "Platform", label: "Overview", icon: "layout-dashboard" },
  { href: "/admin/businesses", group: "Platform", label: "Businesses", icon: "store" },
  { href: "/admin/subscriptions", group: "Platform", label: "Subscriptions", icon: "credit-card" },
  { href: "/admin/usage", group: "Platform", label: "Usage", icon: "activity" },
  { href: "/admin/integrations", group: "Configuration", label: "Integrations", icon: "plug" },
  { href: "/admin/settings", group: "Configuration", label: "Platform Settings", icon: "settings" },
] as const;
