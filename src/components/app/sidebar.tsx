"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity, Boxes, ChartColumn, ChefHat, CreditCard, IndianRupee, LayoutDashboard,
  MessageCircle, MessageSquare, Plug, Receipt, Settings, Store, Users, Utensils, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { TONE_TEXT, type Tone } from "@/lib/tones";

const ICONS: Record<string, LucideIcon> = {
  "layout-dashboard": LayoutDashboard, receipt: Receipt, utensils: Utensils, boxes: Boxes,
  "chef-hat": ChefHat, users: Users, "indian-rupee": IndianRupee, "chart-column": ChartColumn,
  settings: Settings, store: Store, "credit-card": CreditCard, activity: Activity, plug: Plug, "message-square": MessageSquare, "message-circle": MessageCircle,
};

const ICON_TONE: Record<string, Tone> = {
  "layout-dashboard": "indigo", receipt: "sky", "chef-hat": "amber", "indian-rupee": "emerald",
  utensils: "rose", boxes: "violet", users: "teal", "chart-column": "indigo", settings: "slate",
  "message-square": "emerald", store: "teal", "credit-card": "violet", activity: "rose", plug: "amber", "message-circle": "emerald",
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
                  "group relative flex shrink-0 items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-[color,background-color,transform] duration-200 active:scale-[0.98] motion-reduce:transform-none hover:bg-tint/[0.04] hover:text-foreground",
                  active && "bg-tint/[0.06] text-foreground shadow-[inset_0_1px_0_0_oklch(1_0_0/0.05)]",
                )}
              >
                <span aria-hidden className={cn("absolute inset-y-2 -left-3 hidden w-0.5 origin-center rounded-r-full bg-brand transition-[transform,opacity] duration-300 ease-out md:block", active ? "scale-y-100 opacity-100" : "scale-y-0 opacity-0")} />
                <Icon className={cn("size-4 transition-[opacity,transform] duration-200 group-hover:scale-110 motion-reduce:group-hover:scale-100", TONE_TEXT[ICON_TONE[item.icon] ?? "slate"], active ? "opacity-100" : "opacity-75 group-hover:opacity-100")} aria-hidden />
                {item.label}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
