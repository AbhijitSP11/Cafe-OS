import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { AppShell } from "@/components/app/shell";
import { SIMULATOR_NAV, TENANT_NAV } from "@/components/app/nav";
import { simulatorEnabled } from "@/lib/simulator";
import { requireTenant } from "@/lib/auth/context";
import { switchTenant } from "./actions";

// Auth-gated: reads the session per request, so this segment renders on the server at request time.
export const instant = false;

export default async function TenantLayout({ children }: LayoutProps<"/app">) {
  const ctx = await requireTenant();
  const nav = [...TENANT_NAV, ...(simulatorEnabled() ? [SIMULATOR_NAV] : [])].filter((i) => ctx.permissions.has(i.permission));

  const initials = ctx.tenant.name.replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "B";
  const header = (
    <div className="rounded-xl border border-border bg-card/60 p-2.5 surface-highlight">
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-emerald-400/80 to-teal-600 text-xs font-semibold text-white shadow-[inset_0_1px_0_0_oklch(1_0_0/0.25)]">
          {initials}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium leading-tight">{ctx.tenant.name}</p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{ctx.role === "staff" ? "Kitchen staff" : "Owner"}</p>
        </div>
        {ctx.tenant.status !== "active" ? <Badge variant="warning" className="capitalize">{ctx.tenant.status}</Badge> : null}
      </div>
      {ctx.memberships.length > 1 ? (
        <form action={switchTenant} className="mt-2.5 flex gap-1 border-t border-border pt-2.5">
          <label htmlFor="slug" className="sr-only">Switch business</label>
          <select id="slug" name="slug" defaultValue={ctx.tenant.slug} className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-card px-2 text-xs">
            {ctx.memberships.map((m) => (
              <option key={m.slug} value={m.slug}>{m.name}</option>
            ))}
          </select>
          <button type="submit" className="rounded-lg border border-input px-2.5 text-xs hover:bg-accent">Go</button>
        </form>
      ) : null}
    </div>
  );

  const footer = ctx.isPlatformAdmin ? (
    <Link href="/admin" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-white/[0.04] hover:text-foreground">
      <ShieldCheck className="size-4" aria-hidden /> Platform admin
    </Link>
  ) : null;

  return (
    <AppShell nav={nav} root="/app" header={header} footer={footer}>
      {children}
    </AppShell>
  );
}
