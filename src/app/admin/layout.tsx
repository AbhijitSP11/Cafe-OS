import Link from "next/link";
import { ShieldCheck, Store } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { AppShell } from "@/components/app/shell";
import { ADMIN_NAV } from "@/components/app/nav";
import { getMemberships, requirePlatformAdmin } from "@/lib/auth/context";

// Auth-gated: reads the session per request, so this segment renders on the server at request time.
export const instant = false;

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const user = await requirePlatformAdmin();
  const hasTenant = (await getMemberships()).length > 0;
  return (
    <AppShell
      nav={[...ADMIN_NAV]}
      root="/admin"
      header={
        <div className="flex items-center gap-3 rounded-xl border border-border bg-card/60 p-2.5 surface-highlight">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-violet-400/80 to-indigo-600 text-white shadow-[inset_0_1px_0_0_oklch(1_0_0/0.25)]">
            <ShieldCheck className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium leading-tight">{user.email}</p>
            <Badge className="mt-1">Platform admin</Badge>
          </div>
        </div>
      }
      footer={
        hasTenant ? (
          <Link href="/app" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-white/[0.04] hover:text-foreground">
            <Store className="size-4" aria-hidden /> Business dashboard
          </Link>
        ) : null
      }
    >
      {children}
    </AppShell>
  );
}
