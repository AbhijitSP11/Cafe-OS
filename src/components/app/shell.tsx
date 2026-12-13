import Link from "next/link";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SidebarNav } from "./sidebar";

export function AppShell({
  nav,
  root,
  header,
  footer,
  children,
}: {
  nav: { href: string; label: string; icon: string }[];
  root: string;
  header: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className="flex flex-col gap-4 border-b border-border bg-card/40 p-4 md:sticky md:top-0 md:h-dvh md:w-60 md:border-b-0 md:border-r">
        <Link href={root} className="flex items-center gap-2 px-2 font-semibold">
          <span className="grid size-7 place-items-center rounded-md bg-primary text-sm text-primary-foreground">B</span>
          BatchFlow
        </Link>
        {header}
        <div className="-mx-1 overflow-x-auto md:mx-0 md:flex-1 md:overflow-visible">
          <SidebarNav items={nav} root={root} />
        </div>
        <div className="flex flex-col gap-2">
          {footer}
          <form action="/auth/signout" method="post">
            <Button type="submit" variant="ghost" size="sm" className="w-full justify-start text-muted-foreground">
              <LogOut /> Sign out
            </Button>
          </form>
        </div>
      </aside>
      <main className="flex-1 p-4 md:p-8">{children}</main>
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions}
    </div>
  );
}

export function ComingSoon({ phase, what }: { phase: number; what: string }) {
  return (
    <div className="rounded-xl border border-dashed border-border p-10 text-center">
      <p className="text-sm font-medium">Arrives in Phase {phase}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{what}</p>
    </div>
  );
}
