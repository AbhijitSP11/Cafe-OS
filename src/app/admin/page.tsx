import Link from "next/link";
import { PauseCircle, Plus, Rocket, Store } from "lucide-react";
import { StatCard } from "@/components/app/stat-card";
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
        description="Every business on BatchFlow, by status."
        actions={<Button asChild><Link href="/admin/businesses/new"><Plus /> Onboard a business</Link></Button>}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Active businesses" icon={Store} tone="emerald" value={String(count("active"))} hint="Live on BatchFlow" href="/admin/businesses" />
        <StatCard label="Onboarding" icon={Rocket} tone="sky" value={String(count("onboarding"))} hint="Still in setup" href="/admin/businesses" />
        <StatCard label="Suspended" icon={PauseCircle} tone="amber" value={String(count("suspended"))} hint="Access paused" href="/admin/businesses" />
      </div>
    </>
  );
}
