/**
 * Long-running background worker. Polls every POLL_MS (default 5s).
 *
 *   pnpm worker
 *
 * Safe to run several copies: jobs are claimed with SKIP LOCKED.
 */
import { createClient } from "@supabase/supabase-js";
import { hostname } from "node:os";
import { runJobsOnce } from "../src/lib/jobs/runner";
import { reportError } from "../src/lib/monitoring";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const worker = `${hostname()}-${process.pid}`;
const pollMs = Number(process.env.POLL_MS ?? 5000);
let stopping = false;

process.on("SIGINT", () => (stopping = true));
process.on("SIGTERM", () => (stopping = true));

async function loop() {
  console.log(`[worker ${worker}] started, polling every ${pollMs}ms`);
  while (!stopping) {
    try {
      const r = await runJobsOnce(db, worker);
      if (r.claimed || r.swept) console.log(`[worker] ${JSON.stringify(r)}`);
    } catch (e) {
      await reportError(e, { where: "worker", worker });
    }
    await new Promise((res) => setTimeout(res, pollMs));
  }
  console.log("[worker] stopped");
}

void loop();
