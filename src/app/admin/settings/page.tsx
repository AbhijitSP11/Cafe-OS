import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, NativeSelect } from "@/components/ui/input";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { savePlatformSettings } from "../actions";

export const metadata = { title: "Platform settings" };

export default async function PlatformSettingsPage() {
  await requirePlatformAdmin();
  const supabase = await createClient();
  const [{ data: s }, { data: plans }] = await Promise.all([
    supabase.from("platform_settings").select("*").maybeSingle(),
    supabase.from("plans").select("code, name").eq("is_active", true).order("sort"),
  ]);

  return (
    <>
      <PageHeader title="Platform settings" description="Defaults for new businesses and how they reach Viora Tech for support." />
      <Card className="max-w-2xl">
        <CardHeader><CardTitle>Defaults and support</CardTitle><CardDescription>Changes apply to businesses onboarded from now on.</CardDescription></CardHeader>
        <CardContent>
          <ActionForm action={savePlatformSettings} className="grid gap-4 sm:grid-cols-2">
            <Field name="default_plan_code" label="Starting plan">
              <NativeSelect defaultValue={s?.default_plan_code ?? "trial"}>
                {(plans ?? []).map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
              </NativeSelect>
            </Field>
            <Field name="default_trial_days" label="Trial length (days)"><Input type="number" min={0} max={90} defaultValue={s?.default_trial_days ?? 14} /></Field>
            <Field name="support_email" label="Support email"><Input type="email" defaultValue={s?.support_email ?? ""} placeholder="support@yourdomain.com" /></Field>
            <Field name="support_phone" label="Support phone"><Input type="tel" defaultValue={s?.support_phone ?? ""} placeholder="+91 98xxx xxxxx" /></Field>
            <div className="sm:col-span-2"><SubmitButton pendingText="Saving…">Save settings</SubmitButton></div>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
