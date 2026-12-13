"use client";

import * as React from "react";
import { useActionState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/input";
import { initialActionState } from "@/lib/action-state";
import { REJECT_REASONS } from "@/lib/orders";
import { cn } from "@/lib/utils";
import { approvePayment, rejectPayment } from "./actions";

/** Approve, or reject with a reason. Ids are per submission so several cards can share a page. */
export function ReviewActions({ submissionId }: { submissionId: string }) {
  const [approveState, approve, approving] = useActionState(approvePayment, initialActionState);
  const [rejectState, reject, rejecting] = useActionState(rejectPayment, initialActionState);
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const busy = approving || rejecting;
  const state = rejectState.message ? rejectState : approveState;
  const selectId = `reason-${submissionId}`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <form action={approve}>
          <input type="hidden" name="submission_id" value={submissionId} />
          <Button type="submit" disabled={busy}><Check /> {approving ? "Approving…" : "Approve payment"}</Button>
        </form>
        {!rejectOpen ? (
          <Button type="button" variant="outline" disabled={busy} onClick={() => setRejectOpen(true)}><X /> Reject</Button>
        ) : null}
      </div>
      {rejectOpen ? (
        <form action={reject} className="flex flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-end">
          <input type="hidden" name="submission_id" value={submissionId} />
          <div className="flex flex-1 flex-col gap-1.5">
            <Label htmlFor={selectId}>Reason for rejecting</Label>
            <NativeSelect id={selectId} name="reason" defaultValue="" required>
              <option value="" disabled>Choose a reason…</option>
              {REJECT_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </NativeSelect>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={() => setRejectOpen(false)} disabled={busy}>Keep</Button>
            <Button type="submit" variant="destructive" disabled={busy}>{rejecting ? "Rejecting…" : "Reject payment"}</Button>
          </div>
        </form>
      ) : null}
      {state.message ? (
        <p role={state.ok ? "status" : "alert"} className={cn("text-sm", state.ok ? "text-success" : "text-destructive")}>{state.message}</p>
      ) : null}
    </div>
  );
}
