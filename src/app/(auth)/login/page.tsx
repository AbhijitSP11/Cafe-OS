import Link from "next/link";
import type { Metadata } from "next";
import { AuthShell } from "@/components/app/auth-shell";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { Input } from "@/components/ui/input";
import { signIn } from "../actions";

// Auth-gated: reads the session per request, so this segment renders on the server at request time.
export const instant = false;

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next, error } = await searchParams;
  return (
    <AuthShell
      title="Sign in"
      description="Owners, kitchen staff and platform admins all sign in here."
      footer={<Link href="/forgot-password" className="underline underline-offset-4">Forgot your password?</Link>}
    >
      {error ? (
        <p role="alert" className="mb-4 text-sm text-destructive">
          That link is invalid or has expired. Sign in or request a new one.
        </p>
      ) : null}
      <ActionForm action={signIn}>
        <input type="hidden" name="next" value={typeof next === "string" ? next : ""} />
        <Field name="email" label="Email">
          <Input type="email" autoComplete="email" required />
        </Field>
        <Field name="password" label="Password">
          <Input type="password" autoComplete="current-password" required />
        </Field>
        <SubmitButton pendingText="Signing in…">Sign in</SubmitButton>
      </ActionForm>
    </AuthShell>
  );
}
