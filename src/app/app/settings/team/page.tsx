import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ActionForm, Field, SubmitButton } from "@/components/app/action-form";
import { PageHeader } from "@/components/app/shell";
import { requireTenant } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { inviteStaff, setStaffStatus } from "./actions";

export const metadata = { title: "Team" };

export default async function TeamPage() {
  const ctx = await requireTenant("team.manage");
  const supabase = await createClient();
  const { data: members } = await supabase
    .from("tenant_users")
    .select("id, user_id, role, status, display_name, created_at")
    .eq("tenant_id", ctx.tenant.tenantId)
    .order("created_at");

  return (
    <>
      <PageHeader title="Team" description="Kitchen staff can see orders and update preparation. They can't approve payments or change settings." />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem] *:min-w-0">
        <Card>
          <CardHeader><CardTitle>Members</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr><th className="py-2 font-medium">Name</th><th className="font-medium">Role</th><th className="font-medium">Status</th><th /></tr>
              </thead>
              <tbody>
                {(members ?? []).map((m) => (
                  <tr key={m.id} className="border-t border-border">
                    <td className="py-2">{m.display_name ?? "—"}{m.user_id === ctx.user.id ? <span className="text-muted-foreground"> (you)</span> : null}</td>
                    <td><Badge variant="secondary">{m.role === "owner" ? "Owner" : "Kitchen staff"}</Badge></td>
                    <td><Badge variant={m.status === "active" ? "success" : "destructive"} className="capitalize">{m.status}</Badge></td>
                    <td className="text-right">
                      {m.role === "staff" ? (
                        <form action={setStaffStatus}>
                          <input type="hidden" name="member_id" value={m.id} />
                          <input type="hidden" name="status" value={m.status === "active" ? "disabled" : "active"} />
                          <Button size="sm" variant="ghost" type="submit">{m.status === "active" ? "Disable" : "Re-enable"}</Button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Invite kitchen staff</CardTitle>
            <CardDescription>They&apos;ll get an email to set a password.</CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={inviteStaff} resetOnSuccess>
              <Field name="display_name" label="Name"><Input /></Field>
              <Field name="email" label="Email"><Input type="email" /></Field>
              <SubmitButton pendingText="Sending…">Send invite</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
