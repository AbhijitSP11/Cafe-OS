"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The sidebar sits beside the page from `md` up. Below that it becomes a slide-in drawer opened from a
 * compact top bar, so phones get the full grouped navigation instead of a cramped horizontal strip.
 */
export function ResponsiveSidebar({ brand, children }: { brand: React.ReactNode; children: React.ReactNode }) {
  const pathname = usePathname();
  // The drawer remembers the page it was opened on, so following a link closes it without an effect.
  const [openOn, setOpenOn] = React.useState<string | null>(null);
  const open = openOn === pathname;
  const panelRef = React.useRef<HTMLElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const trigger = triggerRef.current;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenOn(null);
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      trigger?.focus();
    };
  }, [open]);

  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-background/85 px-4 backdrop-blur-md md:hidden">
        {brand}
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpenOn(pathname)}
          aria-label="Open navigation"
          aria-expanded={open}
          aria-controls="app-sidebar"
          className="-mr-1.5 grid size-10 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-tint/[0.05] hover:text-foreground"
        >
          <Menu className="size-5" aria-hidden />
        </button>
      </header>
      <div
        aria-hidden
        onClick={() => setOpenOn(null)}
        className={cn(
          "fixed inset-0 z-40 bg-black/30 backdrop-blur-[2px] transition-opacity duration-200 md:hidden dark:bg-black/50",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <aside
        id="app-sidebar"
        ref={panelRef}
        tabIndex={-1}
        aria-label="Sidebar"
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col gap-5 overflow-y-auto border-r border-border bg-background px-4 py-5 shadow-2xl outline-none duration-200 ease-out motion-reduce:transition-none",
          "md:sticky md:top-0 md:z-auto md:h-dvh md:w-64 md:max-w-none md:shrink-0 md:translate-x-0 md:border-r-0 md:shadow-none md:visible md:transition-none",
          // Visibility flips at once on open (so the panel can take focus) and only after the slide on close.
          open ? "visible translate-x-0 transition-transform" : "invisible -translate-x-full transition-[transform,visibility]",
        )}
      >
        <div className="flex items-center justify-between">
          {brand}
          <button
            type="button"
            onClick={() => setOpenOn(null)}
            aria-label="Close navigation"
            className="-mr-1.5 grid size-9 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-tint/[0.05] hover:text-foreground md:hidden"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        {children}
      </aside>
    </>
  );
}
