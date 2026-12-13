"use client";

import { Moon, Sun } from "lucide-react";

/** Switches between the light (default) and dark themes; the choice is kept in localStorage. */
export function ThemeToggle() {
  function toggle() {
    const root = document.documentElement;
    root.classList.add("theme-transition");
    const dark = root.classList.toggle("dark");
    window.setTimeout(() => root.classList.remove("theme-transition"), 300);
    try {
      localStorage.setItem("theme", dark ? "dark" : "light");
    } catch {
      // Storage can be unavailable (private mode); the switch still applies to this page.
    }
  }
  return (
    <button
      type="button"
      onClick={toggle}
      className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-tint/[0.04] hover:text-foreground"
    >
      <Moon className="size-4 text-indigo-500 dark:hidden" aria-hidden />
      <Sun className="hidden size-4 text-amber-400 dark:block" aria-hidden />
      <span className="dark:hidden">Dark mode</span>
      <span className="hidden dark:inline">Light mode</span>
    </button>
  );
}

