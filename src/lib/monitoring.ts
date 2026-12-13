/**
 * Error reporting (Phase 6). Every server error is logged as one JSON line
 * (searchable in Vercel / any log drain). If ERROR_WEBHOOK_URL is set, a short
 * alert is also POSTed there as `{ text }`, which Slack, Discord (/slack) and
 * most chat or incident tools accept. Swap this for Sentry or similar later
 * without touching callers.
 *
 * No "server-only" import: the standalone worker uses it too.
 */

export type ErrorContext = Record<string, string | number | boolean | null | undefined>;

const MAX_ALERTS_PER_MINUTE = 10;
let windowStart = 0;
let sentInWindow = 0;

export async function reportError(error: unknown, context: ErrorContext = {}): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  const digest = typeof error === "object" && error && "digest" in error ? String((error as { digest: unknown }).digest) : undefined;
  console.error(
    JSON.stringify({ level: "error", at: new Date().toISOString(), message, digest, ...context, stack: error instanceof Error ? error.stack : undefined }),
  );

  const url = process.env.ERROR_WEBHOOK_URL?.trim();
  if (!url || !/^https:\/\//.test(url)) return;

  const now = Date.now();
  if (now - windowStart > 60_000) {
    windowStart = now;
    sentInWindow = 0;
  }
  if (++sentInWindow > MAX_ALERTS_PER_MINUTE) return;

  const where = Object.entries(context)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");
  const env = process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "unknown";
  try {
    await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: `BatchFlow error (${env}): ${message.slice(0, 300)}${where ? `\n${where}` : ""}` }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Alerting must never break the request or job that failed.
  }
}
