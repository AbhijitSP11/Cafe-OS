# Deploying BatchFlow

This is the path from the local setup to a production deployment for the JKT's Panwich pilot.
Anything in `<angle brackets>` is a placeholder for an account or value we don't have yet.

## 1. Hosted Supabase

1. Create a project at supabase.com in the Mumbai region (`ap-south-1`), on a plan with daily backups (Pro, for point-in-time recovery when there is real order data).
2. Link and push the schema from this repo:
   ```bash
   npx supabase login
   npx supabase link --project-ref <project-ref>
   npx supabase db push            # applies supabase/migrations in order
   ```
3. **Auth → URL configuration:** Site URL `https://<your-domain>`, redirect URL `https://<your-domain>/auth/confirm` (invites and password resets land there).
4. **Auth → SMTP:** add a real sender (for example Resend SMTP) so invites and password resets don't hit Supabase's low default email limit.
5. **Storage:** migration 4 creates the private `payment-proofs` bucket. Leave it private; the app serves screenshots through short-lived signed URLs.
6. Create the first platform admin. Invite yourself from **Auth → Users**, then in the SQL editor:
   ```sql
   insert into public.platform_admins (user_id)
   select id from auth.users where email = '<your email>';
   ```
   Don't run `pnpm seed:dev` against production: it creates test accounts.

## 2. Environment variables

Set these in the host (Vercel: Project → Settings → Environment Variables). `/admin/integrations` shows which are set, without showing values.

| Variable | Required | Where it comes from |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | yes | Supabase → Project settings → API |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | same page, `anon` key |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | same page, `service_role` key. Server only, never expose it |
| `NEXT_PUBLIC_APP_URL` | yes | `https://<your-domain>` |
| `CRON_SECRET` | yes | `openssl rand -hex 32` |
| `WHATSAPP_VERIFY_TOKEN` | yes | any random string; you type the same into Meta |
| `WHATSAPP_APP_SECRET` | yes | Meta app → App settings → Basic → App secret |
| `WHATSAPP_TOKEN_KEY` | yes | `openssl rand -base64 32`. Keep it safe: losing it means re-entering every business's token |
| `WHATSAPP_ACCESS_TOKEN` | no | platform-wide system user token, used when a business has none |
| `WHATSAPP_GRAPH_VERSION` | no | defaults to `v23.0` |
| `RESEND_API_KEY`, `SUMMARY_FROM_EMAIL` | no | for the 9 PM summary email; skipped when empty |
| `ERROR_WEBHOOK_URL` | no | HTTPS webhook for error alerts (Slack incoming webhook, etc.) |
| `ENABLE_DEV_SIMULATOR` | no | leave unset in production |

## 3. Vercel

1. Import the GitHub repo. Framework preset: Next.js; install command `pnpm install`; build `pnpm build`.
2. Add the environment variables above for Production (and Preview, pointing at a separate Supabase project if you want preview deployments).
3. Add the domain and set `NEXT_PUBLIC_APP_URL` to it.

## 4. Background jobs (required)

Reservation expiry, WhatsApp sends, retries and the nightly summary all run from the `background_jobs` table, and something must drain it every minute. Pick one:

- **Vercel Cron** (`vercel.json` is already set to every minute). Vercel sends `Authorization: Bearer $CRON_SECRET` automatically. Per-minute crons need a paid Vercel plan; on Hobby, use one of the other options.
- **Supabase Cron + pg_net** (works on any Vercel plan). Enable the `pg_cron` and `pg_net` extensions, then:
  ```sql
  select cron.schedule('batchflow-jobs', '* * * * *', $$
    select net.http_get(
      url := 'https://<your-domain>/api/cron/jobs',
      headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>')
    );
  $$);
  ```
- **A worker process** on any Node host (Railway, Render, Fly, a small VM): `pnpm install && pnpm worker:prod` with the same environment variables. Polls every 5 seconds, so expiries and notifications are quicker than with a cron. Safe to run alongside a cron.

## 5. WhatsApp (Meta)

1. In Meta for Developers, create a Business app with the WhatsApp product, linked to the business's verified Meta Business account.
2. **WhatsApp → Configuration → Webhook:** Callback URL `https://<your-domain>/api/whatsapp/webhook`, verify token = `WHATSAPP_VERIFY_TOKEN`. Subscribe to the `messages` field.
3. Create a system user with `whatsapp_business_messaging` and `whatsapp_business_management`, generate a permanent token.
4. In BatchFlow, **Admin → Businesses → (business) → WhatsApp connection:** phone number ID, business account ID, the token, status `test` first.
5. Submit the utility templates for approval in WhatsApp Manager, then enter their names on the same form:
   - order updates: body `Your order {{1}} from {{2}} is {{3}}.`
   - nightly summary (optional): one text variable.
6. Place a test order from a test number, then switch the status to `production`.

## 6. Monitoring

- **Uptime:** point a monitor (BetterStack, UptimeRobot, etc.) at `GET /api/health`. It returns 200 `{"status":"ok"}`, or 503 when the database is unreachable or jobs have been waiting more than 5 minutes (the worker or cron has stopped). With `Authorization: Bearer $CRON_SECRET` it also returns the counts and problems.
- **Errors:** every server error (pages, route handlers, server actions) and every job that runs out of retries is logged as one JSON line and, if `ERROR_WEBHOOK_URL` is set, posted there (max 10 alerts a minute). Vercel's log view and log drains can search the JSON.
- **In the app:** `/admin` and `/admin/integrations` show queue health, failed WhatsApp sends and failed incoming messages for the last 24 hours.

## 7. Before the pilot goes live

- [ ] `pnpm test && pnpm test:db` green on `main` (CI runs both on every PR)
- [ ] All required variables show as set on `/admin/integrations`
- [ ] `/api/health` returns 200 and the "last job finished" time on `/admin/integrations` keeps moving
- [ ] JKT's Panwich: menu, batches, slots, UPI ID, operating hours, owner signed in; activated from the admin page
- [ ] WhatsApp test order end to end: order, UTR, approve, confirmation message, kitchen, ready message
- [ ] Two phones racing for the last unit: one gets it, the other is told it's sold out
- [ ] Nightly summary arrives (dashboard, and email/WhatsApp if configured)
- [ ] Supabase backups enabled; the `WHATSAPP_TOKEN_KEY` and `CRON_SECRET` stored in a password manager

## Known gaps

- No Content-Security-Policy header yet (needs nonces for Next's inline scripts); the other security headers are set in `next.config.ts`.
- Subscription billing is recorded by hand; plan limits are shown on `/admin/usage` but not enforced.
- Error alerts are a plain webhook; swap `src/lib/monitoring.ts` for Sentry or similar if you need grouping and traces.
