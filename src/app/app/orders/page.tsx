import { ComingSoon, PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";

export const metadata = { title: "Orders" };

export default async function Page() {
  await requireTenant("orders.view");
  return (
    <>
      <PageHeader title="Orders" />
      <ComingSoon phase={2} what="Order list, search, filters and order details with server-validated status changes." />
    </>
  );
}
