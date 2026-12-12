import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { PageHeader } from "@/components/app/shell";
import { requirePlatformAdmin } from "@/lib/auth/context";
import { BUSINESS_CATEGORIES } from "@/lib/validation/settings";
import { createTenant } from "../../actions";

export const metadata = { title: "Onboard a business" };

export default async function NewBusinessPage() {
  await requirePlatformAdmin();
  return (
    <>
      <PageHeader title="Onboard a business" description="Creates the tenant and emails the owner an invite. No code changes needed." />
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Business details</CardTitle>
          <CardDescription>The owner configures UPI, hours, menu and capacity after accepting the invite.</CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={createTenant}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field name="name" label="Business name"><Input placeholder="JKT's Panwich" /></Field>
              <Field name="slug" label="Slug" hint="Leave blank to generate from the name."><Input placeholder="jkts-panwich" /></Field>
              <Field name="category" label="Category">
                <NativeSelect defaultValue="">
                  <option value="">Choose…</option>
                  {BUSINESS_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                </NativeSelect>
              </Field>
              <Field name="contact_phone" label="Business phone"><Input type="tel" placeholder="+919876543210" /></Field>
            </div>
            <Field name="description" label="Description"><Textarea /></Field>
            <Field name="address" label="Address"><Textarea /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field name="owner_name" label="Owner name"><Input /></Field>
              <Field name="owner_email" label="Owner email"><Input type="email" /></Field>
            </div>
            <SubmitButton className="self-start" pendingText="Creating…">Create business and invite owner</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
