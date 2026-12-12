import Link from "next/link";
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

  const header = (
    <div className="rounded-lg border border-border p-3">
      <p className="truncate text-sm font-medium">{ctx.tenant.name}</p>
      <div className="mt-1 flex items-center gap-2">
        <Badge variant="secondary" className="capitalize">{ctx.role === "staff" ? "Kitchen staff" : "Owner"}</Badge>
        {ctx.tenant.status !== "active" ? <Badge variant="warning" className="capitalize">{ctx.tenant.status}</Badge> : null}
      </div>
      {ctx.memberships.length > 1 ? (
        <form action={switchTenant} className="mt-2 flex gap-1">
          <label htmlFor="slug" className="sr-only">Switch business</label>
          <select id="slug" name="slug" defaultValue={ctx.tenant.slug} className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs">
            {ctx.memberships.map((m) => (
              <option key={m.slug} value={m.slug}>{m.name}</option>
            ))}
          </select>
          <button type="submit" className="rounded-md border border-border px-2 text-xs hover:bg-accent">Go</button>
        </form>
      ) : null}
    </div>
  );

  const footer = ctx.isPlatformAdmin ? (
    <Link href="/admin" className="px-3 text-xs text-muted-foreground underline-offset-4 hover:underline">
      Platform admin →
    </Link>
  ) : null;

  return (
    <AppShell nav={nav} root="/app" header={header} footer={footer}>
      {children}
    </AppShell>
  );
}
