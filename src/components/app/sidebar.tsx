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

type Item = { href: string; label: string; icon: string; group?: string };

export function SidebarNav({ items, root }: { items: Item[]; root: string }) {
  const pathname = usePathname();
  // Consecutive items that share a group render under one heading.
  const groups: { name?: string; items: Item[] }[] = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last && last.name === item.group) last.items.push(item);
    else groups.push({ name: item.group, items: [item] });
  }
  return (
    <nav className="flex gap-0.5 md:flex-col md:gap-5" aria-label="Main">
      {groups.map((g, i) => (
        <div key={g.name ?? i} className="flex gap-0.5 md:flex-col">
          {g.name ? (
            <p className="mb-1.5 hidden px-3 text-[0.6875rem] font-medium uppercase tracking-[0.08em] text-muted-foreground/60 md:block">{g.name}</p>
          ) : null}
          {g.items.map((item) => {
            const Icon = ICONS[item.icon] ?? LayoutDashboard;
            const active = item.href === root ? pathname === root : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group relative flex shrink-0 items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-white/[0.04] hover:text-foreground",
                  active && "bg-white/[0.06] text-foreground shadow-[inset_0_1px_0_0_oklch(1_0_0/0.05)]",
                )}
              >
                {active ? <span aria-hidden className="absolute inset-y-2 -left-3 hidden w-0.5 rounded-r-full bg-brand md:block" /> : null}
                <Icon className={cn("size-4 transition-colors", active ? "text-foreground" : "text-muted-foreground/80 group-hover:text-foreground")} aria-hidden />
                {item.label}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
