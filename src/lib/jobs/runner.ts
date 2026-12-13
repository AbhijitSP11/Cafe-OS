import type { SupabaseClient } from "@supabase/supabase-js";
import { processInbound } from "@/lib/whatsapp/inbound";
import { sendNotification } from "@/lib/whatsapp/notify";
import { runNightlySummary } from "@/lib/reports/nightly";
import { reportError } from "@/lib/monitoring";

/**
 * Persistent job runner (BRD §7.3). Claims due jobs from public.background_jobs
 * with FOR UPDATE SKIP LOCKED, runs the handler, then completes or fails
 * (exponential backoff, dead after max_attempts). Handlers must be idempotent:
 * a job can run more than once if a worker dies mid-way.
 *
 * Takes the client as a parameter so it runs both inside Next (cron route)
 * and in the standalone worker (scripts/worker.ts).
 */

type Job = {
  id: number;
  job_type: string;
  tenant_id: string | null;
  payload: Record<string, unknown>;
  attempts?: number;
  max_attempts?: number;
};
type Handler = (db: SupabaseClient, job: Job) => Promise<void>;

export const handlers: Record<string, Handler> = {
  // Scheduled by reserve_inventory for every hold. Expires stock + slot holds
  // and moves the order to EXPIRED if it is still waiting on payment.
  "reservation.expire": async (db, job) => {
    const tenantId = String(job.payload.tenant_id ?? "");
    const holdKey = String(job.payload.hold_key ?? "");
    if (!tenantId || !holdKey) throw new Error("reservation.expire: payload needs tenant_id and hold_key");
    const { error } = await db.rpc("expire_hold", { p_tenant: tenantId, p_hold_key: holdKey });
    if (error) throw new Error(error.message);
  },
  // A stored WhatsApp webhook message: run it through the ordering bot.
  "whatsapp.inbound": async (db, job) => {
    const id = Number(job.payload.inbound_id);
    if (!Number.isInteger(id)) throw new Error("whatsapp.inbound: payload needs inbound_id");
    await processInbound(db, id);
  },
  // An order update for the customer (created by the order_events trigger).
  "notification.send": async (db, job) => {
    const id = String(job.payload.notification_id ?? "");
    if (!id) throw new Error("notification.send: payload needs notification_id");
    await sendNotification(db, id);
  },
  // 9 PM summary (BRD Module M), scheduled per tenant by schedule_nightly_summaries.
  "report.nightly": async (db, job) => {
    const tenantId = String(job.payload.tenant_id ?? "");
    const date = String(job.payload.date ?? "");
    if (!tenantId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("report.nightly: payload needs tenant_id and date");
    await runNightlySummary(db, tenantId, date);
  },
};

export type RunResult = { claimed: number; succeeded: number; failed: number; swept: number };

export async function runJobsOnce(db: SupabaseClient, worker: string, limit = 20): Promise<RunResult> {
  const result: RunResult = { claimed: 0, succeeded: 0, failed: 0, swept: 0 };

  // Make sure today's nightly summary job exists for every active business.
  const { error: scheduleError } = await db.rpc("schedule_nightly_summaries");
  if (scheduleError) await reportError(scheduleError.message, { where: "schedule_nightly_summaries" });

  const { data: jobs, error } = await db.rpc("claim_jobs", { p_worker: worker, p_limit: limit });
  if (error) throw new Error(`claim_jobs failed: ${error.message}`);

  for (const job of (jobs ?? []) as Job[]) {
    result.claimed++;
    const handler = handlers[job.job_type];
    try {
      if (!handler) throw new Error(`No handler for job type ${job.job_type}`);
      await handler(db, job);
      await db.rpc("complete_job", { p_job: job.id, p_worker: worker });
      result.succeeded++;
    } catch (e) {
      result.failed++;
      await db.rpc("fail_job", { p_job: job.id, p_worker: worker, p_error: e instanceof Error ? e.message : String(e) });
      // Alert once the job has used its last attempt (it is now dead).
      if (job.attempts !== undefined && job.max_attempts !== undefined && job.attempts >= job.max_attempts) {
        await reportError(e, { where: "job", job: job.id, type: job.job_type, tenant: job.tenant_id });
      }
    }
  }

  // Safety net: expire any overdue hold whose job was lost.
  const { data: swept, error: sweepError } = await db.rpc("expire_due_holds", { p_limit: 200 });
  if (sweepError) throw new Error(`expire_due_holds failed: ${sweepError.message}`);
  result.swept = (swept as number | null) ?? 0;

  return result;
}
