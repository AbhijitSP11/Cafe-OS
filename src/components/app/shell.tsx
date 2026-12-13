import Link from "next/link";
import { LogOut } from "lucide-react";
import { SidebarNav } from "./sidebar";

export function BrandMark({ className = "size-8 text-sm" }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`grid place-items-center rounded-[0.6rem] bg-gradient-to-br from-amber-300 via-primary to-orange-600 font-bold text-primary-foreground shadow-[inset_0_1px_0_0_oklch(1_0_0/0.35),0_4px_14px_-4px_oklch(0.7_0.17_55/0.6)] ${className}`}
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
  return (
    <div className="flex min-h-dvh flex-col bg-background md:flex-row">
      <aside className="flex flex-col gap-4 border-b border-border p-4 md:sticky md:top-0 md:h-dvh md:w-64 md:shrink-0 md:gap-5 md:border-b-0 md:px-4 md:py-5">
        <Link href={root} className="flex items-center gap-2.5 px-2 text-[0.9375rem] font-semibold tracking-tight">
          <BrandMark />
          BatchFlow
        </Link>
        {header}
        <div className="-mx-1 overflow-x-auto md:mx-0 md:flex-1 md:overflow-y-auto md:overflow-x-visible">
          <SidebarNav items={nav} root={root} />
        </div>
        <div className="flex gap-1 md:flex-col md:border-t md:border-border md:pt-3">
          {footer}
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-white/[0.04] hover:text-foreground"
            >
              <LogOut className="size-4" aria-hidden /> Sign out
            </button>
          </form>
        </div>
      </aside>
      <main className="min-w-0 flex-1 md:py-2 md:pr-2">
        <div className="min-h-full bg-panel p-4 sm:p-6 md:rounded-2xl md:border md:border-border md:p-8 md:shadow-[inset_0_1px_0_0_oklch(1_0_0/0.03)] lg:p-10">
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
    <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? <div className="mb-2 text-xs font-medium text-muted-foreground">{eyebrow}</div> : null}
        <h1 className="text-[1.75rem] font-semibold leading-tight tracking-[-0.02em]">{title}</h1>
        {description ? <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function ComingSoon({ phase, what }: { phase: number; what: string }) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-dashed border-input bg-card/40 px-6 py-14 text-center">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-24 mx-auto h-48 w-96 rounded-full bg-primary/10 blur-3xl" />
      <span className="relative inline-flex items-center rounded-full border border-primary/25 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
        Phase {phase}
      </span>
      <p className="relative mt-3 text-base font-semibold tracking-tight">Arrives in Phase {phase}</p>
      <p className="relative mx-auto mt-1 max-w-md text-sm text-muted-foreground">{what}</p>
    </div>
  );
}
