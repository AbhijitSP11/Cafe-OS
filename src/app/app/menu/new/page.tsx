import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { ProductForm } from "../product-form";

export const metadata = { title: "Add product" };

export default async function NewProductPage() {
  const ctx = await requireTenant("menu.manage");
  const supabase = await createClient();
  const { data: categories } = await supabase.from("categories").select("id, name").eq("tenant_id", ctx.tenant.tenantId).order("name");
  return (
    <>
      <PageHeader title="Add product" />
      <Card className="max-w-3xl"><CardContent className="pt-5"><ProductForm categories={categories ?? []} /></CardContent></Card>
    </>
  );
}
