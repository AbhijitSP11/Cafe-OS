import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Businesses" };

const VARIANT = { active: "success", onboarding: "warning", suspended: "destructive" } as const;

export default async function BusinessesPage() {
  await requirePlatformAdmin();
  const supabase = await createClient();
  const { data: tenants } = await supabase
    .from("tenants")
    .select("id, name, slug, status, created_at")
    .order("created_at", { ascending: false });

  return (
    <>
      <PageHeader
        title="Businesses"
        actions={<Button asChild><Link href="/admin/businesses/new">Onboard a business</Link></Button>}
      />
      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="p-4 font-medium">Business</th><th className="font-medium">Slug</th><th className="font-medium">Status</th><th className="font-medium">Created</th></tr>
            </thead>
            <tbody>
              {(tenants ?? []).map((t) => (
                <tr key={t.id} className="border-t border-border hover:bg-accent/40">
                  <td className="p-4"><Link href={`/admin/businesses/${t.id}`} className="font-medium hover:underline">{t.name}</Link></td>
                  <td className="font-mono text-xs text-muted-foreground">{t.slug}</td>
                  <td><Badge variant={VARIANT[t.status as keyof typeof VARIANT]} className="capitalize">{t.status}</Badge></td>
                  <td className="text-muted-foreground">{new Date(t.created_at).toLocaleDateString("en-IN")}</td>
                </tr>
              ))}
              {!tenants?.length ? (
                <tr><td colSpan={4} className="p-8 text-center text-muted-foreground">No businesses yet.</td></tr>
              ) : null}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </>
  );
}
