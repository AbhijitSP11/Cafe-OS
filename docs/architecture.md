# BatchFlow architecture notes

## Tenancy

- Every tenant-owned table has `tenant_id` (or a composite FK to a tenant-owned parent, e.g. `inventory_batches (tenant_id, product_id) → products (tenant_id, id)`, so a row can't point at another tenant's parent).
- **The tenant is never taken from the client.** `resolveTenantContext()` reads the signed-in user's active memberships from `tenant_users` (through RLS). The `bf_tenant` cookie only expresses which of *those* memberships to show; a slug the user isn't a member of is ignored.
- Customer-facing entry points (WhatsApp webhook, Phase 4) will resolve the tenant from the WhatsApp phone number id on the server.

## Authorization, in layers

1. `src/proxy.ts` refreshes the Supabase session and redirects signed-out users away from `/app` and `/admin`.
2. Pages call `requireTenant(permission)` / `requirePlatformAdmin()`; server actions call `authorizeTenant(permission)` / `authorizePlatformAdmin()`.
3. Postgres RLS enforces the same rules again. Settings updates run as the user, so a bug in step 2 still can't write another tenant's row.
4. Column-level grants stop tenant users from writing `whatsapp_status`, `tenant_id`, `reserved_qty`, `committed_qty` or `total_capacity` directly.

The service-role client (`lib/supabase/admin.ts`) bypasses RLS. It is used only after step 2, always scoped by the server-resolved tenant id: onboarding, invites, audit writes, and (later) reservation RPCs.

### Roles and permissions

`permissions` + `role_permissions` tables (seeded in the migration). `public.my_permissions(tenant)` returns the caller's permissions; the app hides navigation and guards routes with it.

| Permission | Owner | Kitchen staff |
|---|---|---|
| dashboard.view, orders.view, kitchen.operate | ✓ | ✓ |
| orders.manage, menu.manage, inventory.manage, payments.verify, customers.view, reports.view, settings.manage, team.manage | ✓ | |

Platform admins live in `platform_admins` and can read every tenant; tenant writes from the admin area go through server actions.

## Stock accounting (one model)

```
available = total_capacity − reserved_qty − committed_qty
```

| Event | Change |
|---|---|
| reserve | `reserved += q` only if `available ≥ q` (single conditional UPDATE) |
| payment submitted | hold kept for the review window (`expires_at` extended) |
| confirm | `reserved −= q, committed += q` in one UPDATE |
| expire | `reserved −= q` (idempotent, only due + still live holds) |
| release (before confirm) | `reserved −= q` |
| cancel (after confirm) | `committed −= q` |

A `CHECK (reserved_qty + committed_qty <= total_capacity)` is the backstop. Concurrent requests serialize on the batch row lock and re-check the WHERE clause, so the last unit goes to exactly one customer. Multi-item carts lock batches in `batch_id` order to avoid deadlocks and are all-or-nothing.

Confirming an expired hold re-takes capacity only if it is still available; otherwise `capacity_unavailable` is raised and nothing is confirmed.

## Background jobs

`background_jobs` is a persistent queue: `enqueue_job` (deduped by `dedupe_key`), `claim_jobs` (`FOR UPDATE SKIP LOCKED`, reclaims stale locks), `complete_job`, `fail_job` (exponential backoff, dead after `max_attempts`). Reserving schedules one `reservation.expire` job per hold; `expire_due_reservations()` is a sweeper for lost jobs. The worker process that drains the queue lands in Phase 2 (Supabase Cron or a small Node worker).

## Orders (Phase 2)

**Checkout** is one SQL function, `place_order(tenant, idempotency_key, customer, items, method, slot, address, notes, source)`, called with the service role after the server has resolved the tenant. In one transaction it:

1. returns the existing order if the idempotency key was already used (advisory lock serialises duplicates);
2. checks the business is active and the method is enabled;
3. reserves one unit of slot capacity (conditional UPDATE, same model as batches);
4. resolves each product to its batch for the slot's date and snapshots name, price and prep notes;
5. reserves batch stock through `reserve_inventory` (all-or-nothing);
6. upserts the customer (one per phone per tenant) and writes the order, items and two events (`reserved`, `payment_pending`).

Any failure rolls back everything, so a customer never holds a slot without stock or vice versa.

**Statuses** follow BRD §7.1. `order_transitions` lists every legal move; `transition_order` rejects anything else, is idempotent for a repeat of the current status, and applies stock side effects in the same transaction:

| Into | Stock effect |
|---|---|
| cancelled | release held stock + slot, or return committed stock + slot if already confirmed |
| expired | only once `expires_at` has passed; expires stock + slot holds |
| confirmed | commit stock + slot; an expired hold is revalidated and fails with `capacity_unavailable` rather than confirming silently |

`payment_status` is a separate column. Dashboard permissions per target status live in `src/lib/orders.ts` (`TRANSITION_PERMISSION`): owners cancel, kitchen staff move confirmed orders through preparing → ready → completed/dispatched. Payment approval (`payment_review → confirmed`) arrives with Phase 3.

**Expiry**: `reserve_inventory` schedules a `reservation.expire` job at the hold's expiry. The worker calls `expire_hold`, which expires stock and slot holds and moves the order to `expired` if it is still awaiting payment. `expire_due_holds()` sweeps anything a lost job missed.

**Customers**: personal data is visible to owners only (`customers.view`). Kitchen staff see the name and phone snapshotted on the order, which they need for handoff.

## Payments and kitchen (Phase 3)

- **Submission** (`submit_payment`, service role only): the customer sends a 12-digit UTR and an optional screenshot. The order moves `payment_pending → payment_review` (or `payment_rejected → payment_review` on a retry), `payment_status` becomes `submitted`, and the stock and slot holds are extended to at least the slot end. Repeating the same UTR is idempotent; a different UTR while one is under review is refused.
- **Duplicate UTRs**: a UTR already sent for another order in the same business is recorded in `duplicate_of_order_id` and shown in red. It is a flag, not a decision. A partial unique index makes it impossible for one UTR to be *verified* on two orders.
- **Verification** (`verify_payment` / `reject_payment`, after the app checks `payments.verify`): approval goes through `transition_order(→ confirmed)`, which commits stock and revalidates lapsed holds (raising `capacity_unavailable` rather than overselling). Rejection needs a reason; holds are kept so the customer can resend. Nothing confirms an order automatically, and a screenshot is never treated as proof.
- **Screenshots** live in the private `payment-proofs` bucket at `<tenant_id>/<order_id>/<uuid>.<ext>`. The type is sniffed from the file's bytes (JPG/PNG/WebP, max 5 MB). There is no `storage.objects` policy, so only the service role can read or write; the Payments page serves 5-minute signed URLs after checking `payments.verify` and that the path is the tenant's.
- **RLS**: `payment_submissions` is readable only with `payments.verify` (owners). Staff never see payment evidence.
- **Kitchen board** (`/app/kitchen`, `kitchen.operate`): confirmed orders for today or tomorrow by slot, in To prepare → Preparing → Ready → Out for delivery columns, with a per-slot "to make" summary. Moves use `transition_order`; the page refreshes every 15 seconds while visible.

## WhatsApp (Phase 4)

- **Webhook** `/api/whatsapp/webhook`: GET answers Meta's verification with `WHATSAPP_VERIFY_TOKEN`; POST rejects anything without a valid `X-Hub-Signature-256` (HMAC of the raw body with `WHATSAPP_APP_SECRET`). Messages are routed to a tenant by `phone_number_id` (`whatsapp_accounts`), stored once in `whatsapp_inbound` (unique Meta message id, so redeliveries are ignored), queued as a `whatsapp.inbound` job and also processed right after the response via `after()`. Each stored message is claimed once (`received → processed`), so it never runs twice. Delivery statuses update `notifications` (forward only).
- **Bot** (`src/lib/whatsapp/bot.ts`): a deterministic state machine over reply buttons and lists: welcome → day → items → quantity → cart → pickup/delivery → slot → name (→ address) → review → `place_order`, then UPI instructions and a 12-digit UTR or screenshot → `submit_payment`. Free text is used only for name, address, UTR and the keywords MENU, STOP, START, TALK. State lives in `whatsapp_sessions` and is saved before replies are sent.
- **Human handoff**: “Talk to us” sets `handoff`; the bot stays silent until the customer sends MENU or the owner presses Resume bot on `/app/whatsapp`.
- **Notifications**: a trigger on `order_events` inserts a `notifications` row and a `notification.send` job in the same transaction, only for orders whose source is `whatsapp`. Sending respects opt-out (STOP → `customers.service_opted_out_at`) and the 24-hour service window; outside it only the tenant's approved template (`order_update_template`, body `Your order {{1}} from {{2}} is {{3}}.`) is used, otherwise the row is marked skipped with the reason. 429/5xx errors are retried by the job queue; other errors mark the row failed. Order data never depends on a send succeeding.
- **Credentials**: per-tenant tokens are AES-256-GCM encrypted with `WHATSAPP_TOKEN_KEY` and stored in a column no dashboard role can select; `WHATSAPP_ACCESS_TOKEN` is an optional platform-wide fallback. Until a number is connected, sends are skipped and the dev sandbox on `/app/whatsapp` runs the same bot with replies shown in the page.

## Reporting (Phase 5)

- **One source of numbers**: `report_summary(tenant, from, to)` (service role only, called after a `reports.view` check) returns every figure the reports page, overview and nightly summary show. Days are the tenant's local days. Sales count only orders with a **verified** payment; pending payments are shown separately and never added to sales. Ranges are capped at 366 days.
- **Reports page** (`/app/reports`, `reports.view`): today / 7 / 30 days / this month; confirmed sales, orders, average order, pending verification, a daily sales chart (with a table view), pickup vs delivery, product performance and batch utilisation (committed vs capacity). CSV export at `/app/reports/export` escapes formula-like cells.
- **Nightly summary**: each job-runner pass calls `schedule_nightly_summaries()`, which enqueues one `report.nightly` job per tenant once its local clock passes `tenant_settings.summary_hour` (default 21:00), deduped per day. The job stores the summary in `daily_summaries` and delivers it by email (Resend, when `RESEND_API_KEY` and `SUMMARY_FROM_EMAIL` are set) and WhatsApp (when the business has an approved `summary_template`); each channel's outcome is recorded in `delivery`, and an unconfigured channel is marked skipped.

## Platform administration and production (Phase 6)

- **Plans and subscriptions** (migration 7): `plans` (placeholder prices and limits, editable on `/admin/subscriptions`), `subscriptions` (one per business; plan, status trialing/active/past_due/cancelled, trial end, paid period, note) and the singleton `platform_settings` (starting plan, trial length, support contacts). A trigger puts every new business on the default plan's trial. Billing is collected outside BatchFlow and recorded by the platform admin; every change is audited. Owners see their plan on Settings; staff can't see it. Tenant status (onboarding/active/suspended) stays the only switch that turns ordering off.
- **Usage and health**: `platform_usage(from, to)` and `platform_health()` are service-role RPCs called after a platform-admin check. `/admin/usage` shows orders, paid orders, sales, new customers, WhatsApp traffic and members per business per IST month against plan limits (shown, not enforced). `/admin/integrations` shows which environment variables are set (never their values), the webhook URL, queue health and each business's WhatsApp connection.
- **Monitoring**: `src/instrumentation.ts` sends every server error to `reportError` (`src/lib/monitoring.ts`): one JSON log line, plus an optional webhook alert. Jobs that run out of retries and worker crashes are reported the same way. `/api/health` is the uptime check.
- **Hardening**: baseline security headers in `next.config.ts`; `tests/db/security.test.ts` sweeps every table and function so new ones can't ship without RLS, policies, revoked anon access or a pinned `search_path`; `tests/db/concurrency.test.ts` covers races on checkout, payments, scheduling and webhooks. The concurrency suite found that two orders submitting the same UTR at the same moment weren't flagged as duplicates; migration 7 serialises submissions per UTR (verification was already protected by a unique index).
- **Deployment**: see [deployment.md](deployment.md).

## Known limitations

- Logo is a URL field; Supabase Storage uploads (with tenant-scoped policies) come with payment evidence in Phase 3.
- Auth-gated routes set `export const instant = false` and block on the server; streaming them behind Suspense is a later optimisation.
- A signed-in non-admin who opens `/admin` is redirected client-side after the static `<title>` streams; no data is rendered.
- Product variants and add-ons aren't modelled yet; each variant is its own product for now.
- A `payment_rejected` order never expires on its own; the owner cancels it if the customer doesn't resend.
- Refunds for cancelled paid orders are tracked outside BatchFlow for now.
- A WhatsApp message whose processing throws is marked failed and not retried, so an order step is never repeated; the owner sees it in the logs.
- Product lists show at most 10 items per day (a WhatsApp list limit); paging is a later improvement.
