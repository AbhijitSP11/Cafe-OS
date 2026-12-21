import Link from "next/link";
import { LogOut } from "lucide-react";
import { SidebarNav } from "./sidebar";
import { ThemeToggle } from "./theme-toggle";
import { ResponsiveSidebar } from "./responsive-sidebar";

export function BrandMark({ className = "size-8 text-sm" }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`grid place-items-center rounded-[0.6rem] bg-foreground font-bold text-background shadow-[inset_0_-1px_0_0_oklch(0_0_0/0.15)] ${className}`}
    >
      B
    </span>
  );
}

export function AppShell({
  nav,
  root,
  header,
  footer,
  children,
}: {
  nav: { href: string; label: string; icon: string; group?: string }[];
  root: string;
  header: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const brand = (
    <Link href={root} className="flex items-center gap-2.5 rounded-lg px-2 text-[0.9375rem] font-semibold tracking-tight">
      <BrandMark />
      BatchFlow
    </Link>
  );
  return (
    <div className="flex min-h-dvh flex-col bg-background md:flex-row">
      <a
        href="#main-content"
        className="sr-only z-[60] rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>
      <ResponsiveSidebar brand={brand}>
        {header}
        <div className="flex-1 md:overflow-y-auto">
          <SidebarNav items={nav} root={root} />
        </div>
        <div className="flex flex-col gap-0.5 border-t border-border pt-3">
          {footer}
          <ThemeToggle />
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-tint/[0.04] hover:text-foreground"
            >
              <LogOut className="size-4" aria-hidden /> Sign out
            </button>
          </form>
        </div>
      </ResponsiveSidebar>
      <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 outline-none md:py-2 md:pr-2">
        <div className="min-h-full bg-panel px-4 py-6 sm:p-6 md:rounded-2xl md:border md:border-border md:p-8 md:shadow-[inset_0_1px_0_0_oklch(1_0_0/0.03)] lg:p-10">
          <div className="mx-auto w-full max-w-[90rem]">{children}</div>
        </div>
      </main>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  eyebrow?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? <div className="mb-2 text-xs font-medium text-muted-foreground">{eyebrow}</div> : null}
        <h1 className="text-2xl font-semibold leading-tight sm:text-[1.75rem] tracking-[-0.02em]">{title}</h1>
        {description ? <p className="mt-1.5 max-w-2xl text-sm text-pretty text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function ComingSoon({ phase, what }: { phase: number; what: string }) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-dashed border-input bg-card/40 px-6 py-14 text-center">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-24 mx-auto h-48 w-96 rounded-full bg-tint/[0.04] blur-3xl" />
      <span className="relative inline-flex items-center rounded-full border border-border bg-tint/[0.04] px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
        Phase {phase}
      </span>
      <p className="relative mt-3 text-base font-semibold tracking-tight">Arrives in Phase {phase}</p>
      <p className="relative mx-auto mt-1 max-w-md text-sm text-muted-foreground">{what}</p>
    </div>
  );
}
