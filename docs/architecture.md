# BatchFlow architecture notes (Phase 1)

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

## Known limitations (Phase 1)

- Logo is a URL field; Supabase Storage uploads (with tenant-scoped policies) come with payment evidence in Phase 3.
- Auth-gated routes set `export const instant = false` and block on the server; streaming them behind Suspense is a later optimisation.
- A signed-in non-admin who opens `/admin` is redirected client-side after the static `<title>` streams; no data is rendered.
