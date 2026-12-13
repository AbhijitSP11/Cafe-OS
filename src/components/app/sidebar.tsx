"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity, Boxes, ChartColumn, ChefHat, CreditCard, IndianRupee, LayoutDashboard,
  MessageSquare, Plug, Receipt, Settings, Store, Users, Utensils, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

const ICONS: Record<string, LucideIcon> = {
  "layout-dashboard": LayoutDashboard, receipt: Receipt, utensils: Utensils, boxes: Boxes,
  "chef-hat": ChefHat, users: Users, "indian-rupee": IndianRupee, "chart-column": ChartColumn,
  settings: Settings, store: Store, "credit-card": CreditCard, activity: Activity, plug: Plug, "message-square": MessageSquare,
};

export function SidebarNav({ items, root }: { items: { href: string; label: string; icon: string }[]; root: string }) {
  const pathname = usePathname();
  return (
    <nav className="flex flex-col gap-0.5" aria-label="Main">
      {items.map((item) => {
        const Icon = ICONS[item.icon] ?? LayoutDashboard;
        const active = item.href === root ? pathname === root : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-3 rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
              active && "bg-accent text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
