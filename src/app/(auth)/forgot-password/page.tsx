import Link from "next/link";
import type { Metadata } from "next";
import { AuthShell } from "@/components/app/auth-shell";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { Input } from "@/components/ui/input";
import { requestPasswordReset } from "../actions";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return (
    <AuthShell
      title="Reset your password"
      description="We'll email you a link to choose a new password."
      footer={<Link href="/login" className="underline underline-offset-4">Back to sign in</Link>}
    >
      <ActionForm action={requestPasswordReset}>
        <Field name="email" label="Email">
          <Input type="email" autoComplete="email" required />
        </Field>
        <SubmitButton pendingText="Sending…">Send reset link</SubmitButton>
      </ActionForm>
    </AuthShell>
  );
}
