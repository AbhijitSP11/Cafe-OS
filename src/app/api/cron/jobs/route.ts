import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { runJobsOnce } from "@/lib/jobs/runner";

/**
 * Drains due background jobs. Call every minute from a scheduler (Vercel
 * Cron, Supabase Cron + pg_net, or any uptime pinger) with
 * `Authorization: Bearer $CRON_SECRET`. The standalone worker
 * (`pnpm worker`) does the same thing in a loop.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const ok =
    Boolean(secret) &&
    header.length === expected.length &&
    timingSafeEqual(Buffer.from(header), Buffer.from(expected));
  if (!ok) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const result = await runJobsOnce(createAdminClient(), `cron-${crypto.randomUUID().slice(0, 8)}`, 50);
  return NextResponse.json(result);
}
