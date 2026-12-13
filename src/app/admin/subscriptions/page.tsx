import { ComingSoon, PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";

export const metadata = { title: "Subscriptions" };

export default async function Page() {
  await requirePlatformAdmin();
  return (
    <>
      <PageHeader title="Subscriptions" />
      <ComingSoon phase={6} what="Plans and billing per business." />
    </>
  );
}
