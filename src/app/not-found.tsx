import Link from "next/link";
import { AuthShell } from "@/components/app/auth-shell";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <AuthShell title="Page not found" description="That page doesn't exist or was moved. Check the address, or head back to your dashboard.">
      <Button asChild className="w-full">
        <Link href="/app">Go to dashboard</Link>
      </Button>
    </AuthShell>
  );
}
