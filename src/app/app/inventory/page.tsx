import { ComingSoon, PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";

export const metadata = { title: "Inventory" };

export default async function Page() {
  await requireTenant("inventory.manage");
  return (
    <>
      <PageHeader title="Inventory" />
      <ComingSoon phase={2} what="Daily batches per product with reserved, committed and remaining capacity. The atomic reservation engine behind it is already in the database." />
    </>
  );
}
