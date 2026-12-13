import { ComingSoon, PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";

export const metadata = { title: "Customers" };

export default async function Page() {
  await requireTenant("customers.view");
  return (
    <>
      <PageHeader title="Customers" />
      <ComingSoon phase={2} what="Customer records, order history and consent preferences, per business." />
    </>
  );
}
