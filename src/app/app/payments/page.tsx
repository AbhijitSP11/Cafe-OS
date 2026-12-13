import { ComingSoon, PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";

export const metadata = { title: "Payments" };

export default async function Page() {
  await requireTenant("payments.verify");
  return (
    <>
      <PageHeader title="Payments" />
      <ComingSoon phase={3} what="UPI payment review queue: UTR, screenshot, approve or reject. Screenshots never auto-approve." />
    </>
  );
}
