import Link from "next/link";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Platform overview" };

export default async function AdminOverview() {
  await requirePlatformAdmin();
  const supabase = await createClient();
  const { data: tenants } = await supabase.from("tenants").select("status");
  const count = (s: string) => (tenants ?? []).filter((t) => t.status === s).length;
  return (
    <>
      <PageHeader
        title="Platform overview"
        actions={<Button asChild><Link href="/admin/businesses/new">Onboard a business</Link></Button>}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          ["Active businesses", count("active")],
          ["Onboarding", count("onboarding")],
          ["Suspended", count("suspended")],
        ].map(([label, n]) => (
          <Link key={label} href="/admin/businesses">
            <Card className="transition-colors hover:border-primary/50">
              <CardHeader>
                <CardDescription>{label}</CardDescription>
                <CardTitle className="text-2xl tabular-nums">{n}</CardTitle>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
    </>
  );
}
