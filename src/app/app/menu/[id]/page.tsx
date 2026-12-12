import { notFound } from "next/navigation";
import { z } from "zod";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { ProductForm } from "../product-form";

export const metadata = { title: "Edit product" };

export default async function EditProductPage({ params }: PageProps<"/app/menu/[id]">) {
  const ctx = await requireTenant("menu.manage");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const [{ data: product }, { data: categories }] = await Promise.all([
    supabase.from("products").select("*").eq("id", id).eq("tenant_id", ctx.tenant.tenantId).maybeSingle(),
    supabase.from("categories").select("id, name").eq("tenant_id", ctx.tenant.tenantId).order("name"),
  ]);
  if (!product) notFound();
  return (
    <>
      <PageHeader title={product.name} description="Edit product" />
      <Card className="max-w-3xl"><CardContent className="pt-5"><ProductForm product={product} categories={categories ?? []} /></CardContent></Card>
    </>
  );
}
