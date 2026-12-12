import type { Metadata } from "next";
import { AuthShell } from "@/components/app/auth-shell";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { Input } from "@/components/ui/input";
import { requireUser } from "@/lib/auth/context";
import { updatePassword } from "../actions";

// Auth-gated: reads the session per request, so this segment renders on the server at request time.
export const instant = false;

export const metadata: Metadata = { title: "Choose a password" };

export default async function ResetPasswordPage() {
  const user = await requireUser();
  return (
    <AuthShell title="Choose a password" description={`For ${user.email}. Invited users set their first password here too.`}>
      <ActionForm action={updatePassword}>
        <Field name="password" label="New password" hint="At least 10 characters.">
          <Input type="password" autoComplete="new-password" required />
        </Field>
        <Field name="confirm" label="Confirm password">
          <Input type="password" autoComplete="new-password" required />
        </Field>
        <SubmitButton>Save password</SubmitButton>
      </ActionForm>
    </AuthShell>
  );
}
