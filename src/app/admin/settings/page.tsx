import { ComingSoon, PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";

export const metadata = { title: "Platform Settings" };

export default async function Page() {
  await requirePlatformAdmin();
  return (
    <>
      <PageHeader title="Platform Settings" />
      <ComingSoon phase={6} what="Platform-wide defaults and support contacts." />
    </>
  );
}
