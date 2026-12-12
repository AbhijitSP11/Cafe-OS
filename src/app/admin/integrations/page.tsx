import { ComingSoon, PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";

export const metadata = { title: "Integrations" };

export default async function Page() {
  await requirePlatformAdmin();
  return (
    <>
      <PageHeader title="Integrations" />
      <ComingSoon phase={4} what="WhatsApp Cloud API accounts per business, webhook health and verification." />
    </>
  );
}
