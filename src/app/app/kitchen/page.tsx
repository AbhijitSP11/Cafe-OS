import { ComingSoon, PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";

export const metadata = { title: "Kitchen" };

export default async function Page() {
  await requireTenant("kitchen.operate");
  return (
    <>
      <PageHeader title="Kitchen" />
      <ComingSoon phase={3} what="Queued, Preparing and Ready boards for confirmed orders." />
    </>
  );
}
