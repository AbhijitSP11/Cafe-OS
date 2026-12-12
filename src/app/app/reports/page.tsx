import { ComingSoon, PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";

export const metadata = { title: "Reports" };

export default async function Page() {
  await requireTenant("reports.view");
  return (
    <>
      <PageHeader title="Reports" />
      <ComingSoon phase={5} what="Daily sales, batch utilization and the 9 PM nightly summary, from confirmed records only." />
    </>
  );
}
