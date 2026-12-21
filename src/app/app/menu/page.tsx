import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { formatPaise } from "@/lib/money";
import { PRODUCT_STATUS_LABEL } from "@/lib/validation/commerce";
import { createCategory, deleteCategory, setProductStatus } from "./actions";

export const metadata = { title: "Menu" };

const STATUS_VARIANT = { active: "success", draft: "outline", paused: "warning", sold_out: "destructive", archived: "secondary" } as const;

export default async function MenuPage({ searchParams }: PageProps<"/app/menu">) {
  const ctx = await requireTenant("menu.manage");
  const { saved } = await searchParams;
  const supabase = await createClient();
  const [{ data: categories }, { data: products }] = await Promise.all([
    supabase.from("categories").select("id, name").eq("tenant_id", ctx.tenant.tenantId).order("sort_order").order("name"),
    supabase
      .from("products")
      .select("id, name, description, price_paise, status, sku, category_id")
      .eq("tenant_id", ctx.tenant.tenantId)
      .neq("status", "archived")
      .order("sort_order")
      .order("name"),
  ]);

  const groups = [
    ...(categories ?? []).map((c) => ({ id: c.id, name: c.name, items: (products ?? []).filter((p) => p.category_id === c.id) })),
    { id: "none", name: "Uncategorised", items: (products ?? []).filter((p) => !p.category_id) },
  ].filter((g) => g.items.length > 0);

  return (
    <>
      <PageHeader
        title="Menu"
        description="Products customers can order. Set daily capacity for each one under Inventory."
        actions={<Button asChild><Link href="/app/menu/new"><Plus /> Add product</Link></Button>}
      />
      {saved ? <p role="status" className="mb-4 text-sm text-success">Product saved.</p> : null}
      <div className="grid gap-6 lg:grid-cols-[1fr_18rem] *:min-w-0">
        <div className="flex flex-col gap-6">
          {groups.length === 0 ? (
            <Card><CardContent className="p-10 text-center text-sm text-muted-foreground">No products yet. Add your first one.</CardContent></Card>
          ) : null}
          {groups.map((g) => (
            <Card key={g.id}>
              <CardHeader className="flex-row items-center justify-between pb-4">
                <CardTitle>{g.name}</CardTitle>
                <span className="rounded-full border border-border bg-tint/[0.04] px-2 py-0.5 text-xs tabular-nums text-muted-foreground">{g.items.length} {g.items.length === 1 ? "item" : "items"}</span>
              </CardHeader>
              <CardContent className="overflow-x-auto p-0">
                <table className="w-full text-sm">
                  <tbody>
                    {g.items.map((p) => (
                      <tr key={p.id} className="border-t border-border">
                        <td className="px-5 py-3">
                          <Link href={`/app/menu/${p.id}`} className="font-medium hover:underline underline-offset-4">{p.name}</Link>
                          {p.description ? <p className="line-clamp-1 text-xs text-muted-foreground">{p.description}</p> : null}
                        </td>
                        <td className="w-24 font-medium tabular-nums">{formatPaise(p.price_paise)}</td>
                        <td className="w-28"><Badge variant={STATUS_VARIANT[p.status as keyof typeof STATUS_VARIANT]}>{PRODUCT_STATUS_LABEL[p.status as keyof typeof PRODUCT_STATUS_LABEL]}</Badge></td>
                        <td className="w-28 pr-5 text-right">
                          <form action={setProductStatus} className="inline">
                            <input type="hidden" name="id" value={p.id} />
                            <input type="hidden" name="status" value={p.status === "active" ? "paused" : "active"} />
                            <Button size="sm" variant="ghost" type="submit">{p.status === "active" ? "Pause" : "Activate"}</Button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          ))}
        </div>
        <Card className="self-start">
          <CardHeader>
            <CardTitle>Categories</CardTitle>
            <CardDescription>Group the menu customers see.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <ul className="flex flex-col gap-1 text-sm">
              {(categories ?? []).map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg py-0.5 pl-3 pr-0.5 hover:bg-tint/[0.03]">
                  {c.name}
                  <form action={deleteCategory}>
                    <input type="hidden" name="id" value={c.id} />
                    <Button size="icon" variant="ghost" type="submit" aria-label={`Delete ${c.name}`}><Trash2 /></Button>
                  </form>
                </li>
              ))}
            </ul>
            <ActionForm action={createCategory} resetOnSuccess className="gap-2">
              <Field name="name" label="New category"><Input placeholder="e.g. Sandwiches" /></Field>
              <SubmitButton size="sm" variant="outline">Add category</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
