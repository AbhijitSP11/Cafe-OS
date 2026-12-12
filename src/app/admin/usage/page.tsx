import { ComingSoon, PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";

export const metadata = { title: "Usage" };

export default async function Page() {
  await requirePlatformAdmin();
  return (
    <>
      <PageHeader title="Usage" />
      <ComingSoon phase={6} what="Orders, messages and active businesses across the platform." />
    </>
  );
}
