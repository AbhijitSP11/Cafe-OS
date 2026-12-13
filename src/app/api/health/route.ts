import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { healthProblems, platformHealth } from "@/lib/platform/queries";

/**
 * Uptime check for monitors (BetterStack, UptimeRobot, Vercel checks...).
 * 200 {status:"ok"} when the database answers and the job queue is moving,
 * 503 otherwise. Details (counts and problems) only with
 * `Authorization: Bearer $CRON_SECRET`, so the public answer leaks nothing.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const detailed =
    Boolean(secret) && header.length === expected.length && timingSafeEqual(Buffer.from(header), Buffer.from(expected));

  try {
    const health = await platformHealth(createAdminClient());
    const problems = healthProblems(health);
    // Only a stalled queue makes the app unhealthy; failed sends are warnings.
    const down = health.oldest_due_seconds > 300 || health.stuck_running > 0;
    const body = detailed
      ? { status: down ? "degraded" : "ok", problems, health }
      : { status: down ? "degraded" : "ok" };
    return NextResponse.json(body, { status: down ? 503 : 200, headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ status: "down" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
