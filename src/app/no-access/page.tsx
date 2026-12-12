import { AuthShell } from "@/components/app/auth-shell";
import { Button } from "@/components/ui/button";

export const metadata = { title: "No business access" };

export default function NoAccessPage() {
  return (
    <AuthShell
      title="No business linked yet"
      description="Your account isn't a member of any active business. Ask the business owner to invite you, or contact BatchFlow support if your business was suspended."
    >
      <form action="/auth/signout" method="post">
        <Button variant="outline" className="w-full" type="submit">Sign out</Button>
      </form>
    </AuthShell>
  );
}
