import { notFound } from "next/navigation";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { getTenantSettings } from "@/lib/tenant-settings";
import { loadCatalog } from "@/lib/catalog";
import { simulatorEnabled } from "@/lib/simulator";
import { Simulator, type SimDay } from "./simulator";

export const metadata = { title: "Order simulator (dev)" };

export default async function SimulatorPage() {
  if (!simulatorEnabled()) notFound();
  const ctx = await requireTenant("orders.manage");
  const settings = await getTenantSettings(ctx.tenant.tenantId);
  const tz = settings?.timezone ?? "Asia/Kolkata";
  const days: SimDay[] = await loadCatalog(await createClient(), ctx.tenant.tenantId, tz);

  return (
    <>
      <PageHeader title="Order simulator" description="Walk through the customer ordering flow the way it will work on WhatsApp." />
      <Simulator
        business={{
          name: ctx.tenant.name,
          live: ctx.tenant.status === "active",
          pickup: Boolean(settings?.pickup_enabled),
          delivery: Boolean(settings?.delivery_enabled),
          deliveryFeePaise: settings?.delivery_fee_paise ?? 0,
          timezone: tz,
        }}
        days={days}
      />
    </>
  );
}
