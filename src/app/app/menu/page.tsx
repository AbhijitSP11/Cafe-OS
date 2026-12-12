import { ComingSoon, PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";

export const metadata = { title: "Menu" };

export default async function Page() {
  await requireTenant("menu.manage");
  return (
    <>
      <PageHeader title="Menu" />
      <ComingSoon phase={2} what="Products, categories, variants, add-ons, prices and ordering windows." />
    </>
  );
}
