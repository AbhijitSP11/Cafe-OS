import Link from "next/link";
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
        <div className="rounded-lg border border-border p-3">
          <p className="truncate text-sm font-medium">{user.email}</p>
          <Badge className="mt-1">Platform admin</Badge>
        </div>
      }
      footer={
        hasTenant ? (
          <Link href="/app" className="px-3 text-xs text-muted-foreground underline-offset-4 hover:underline">
            Business dashboard →
          </Link>
        ) : null
      }
    >
      {children}
    </AppShell>
  );
}
