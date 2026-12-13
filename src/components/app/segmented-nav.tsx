"use client";

import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

type Item = { key: string; label: string; href: string };

/**
 * Link tabs with a pill that slides to the selected option. The pill moves as soon as an
 * option is clicked, so it doesn't wait for the server to return the new page.
 */
export function SegmentedNav({ items, active, label }: { items: Item[]; active: string; label: string }) {
  // A click is shown right away; once the page for it arrives, `active` takes over again.
  const [pending, setPending] = React.useState<{ from: string; key: string } | null>(null);
  const selected = pending && pending.from === active ? pending.key : active;

  const pillRef = React.useRef<HTMLSpanElement>(null);
  const tabRefs = React.useRef(new Map<string, HTMLAnchorElement>());

  React.useLayoutEffect(() => {
    const place = () => {
      const pill = pillRef.current;
      const tab = tabRefs.current.get(selected);
      if (!pill || !tab) return;
      pill.style.left = `${tab.offsetLeft}px`;
      pill.style.top = `${tab.offsetTop}px`;
      pill.style.width = `${tab.offsetWidth}px`;
      pill.style.height = `${tab.offsetHeight}px`;
      pill.style.opacity = "1";
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [selected]);

  return (
    <nav className="relative flex flex-wrap gap-1 rounded-xl border border-border bg-tint/[0.025] p-1" aria-label={label}>
      <span
        ref={pillRef}
        aria-hidden
        className="absolute rounded-lg bg-card opacity-0 shadow-sm ring-1 ring-tint/[0.08] transition-[left,top,width,height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none dark:bg-accent"
      />
      {items.map((item) => (
        <Link
          key={item.key}
          ref={(el) => {
            if (el) tabRefs.current.set(item.key, el);
            else tabRefs.current.delete(item.key);
          }}
          href={item.href}
          onClick={() => setPending({ from: active, key: item.key })}
          aria-current={active === item.key ? "page" : undefined}
          className={cn(
            "relative z-10 rounded-lg px-3 py-1.5 text-sm text-muted-foreground transition-colors duration-200 hover:text-foreground",
            selected === item.key && "text-foreground",
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
