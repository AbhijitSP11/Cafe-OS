# BatchFlow

WhatsApp-first commerce and kitchen OS for small-batch food businesses, by Viora Tech.
Multi-tenant SaaS: one codebase, configured per business. Pilot tenant: JKT's Panwich.

**Stack:** Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · shadcn-style UI · Supabase (Postgres, RLS, Auth) · Zod · Vitest

## Status

| Phase | Scope | State |
|---|---|---|
| 1. Foundation | Project structure, auth, tenants, roles, onboarding, business settings | Done (PR #1) |
| 2. Commerce | Menu, batches, slots, atomic checkout, orders, customers, worker, dev simulator | Done (PR #2) |
| 3. Payments & Kitchen | UPI evidence, manual verification, kitchen board | Done (PR #6) |
| 4. WhatsApp | Meta Cloud API, webhooks, bot, notifications, handoff | Done (PR #7) |
| 5. Reporting | Metrics, reports page, CSV, nightly summaries | Done (PR #8) |
| 6. SaaS admin & production | Plans, subscriptions, usage, health, error alerts, security + concurrency suites, deploy guide | Done |

Going live: follow [docs/deployment.md](docs/deployment.md).

## Getting started

Requires Node 22, pnpm, and Docker (for the local Supabase stack).

```bash
pnpm install
pnpm db:start                 # local Supabase; applies supabase/migrations
cp .env.example .env.local    # paste the anon + service_role keys printed by db:start
pnpm seed:dev                 # admin, JKT's Panwich (owner + staff, menu, batches, slots), a second tenant
pnpm dev
pnpm worker                   # in another terminal: expires unpaid orders, runs background jobs
```

Then sign in as the owner and open **Order simulator** to place an order the way a WhatsApp customer will.
The simulator is development-only: it is off in production builds unless `ENABLE_DEV_SIMULATOR=1`.

Seed accounts (password is `DEV_SEED_PASSWORD` from `.env.local`):

| Email | Role |
|---|---|
| `admin@batchflow.test` | Platform admin |
| `owner@jkts.test` | JKT's Panwich owner |
| `staff@jkts.test` | JKT's Panwich kitchen staff |
| `owner@demo.test` | Demo Bakery owner (tenant still onboarding) |

Invite and password-reset emails land in Mailpit at http://127.0.0.1:54324.

## Tests

```bash
pnpm test        # unit tests (validation, redirects, timezone)
pnpm test:db     # database tests against a throwaway Postgres (TEST_DATABASE_URL)
pnpm lint && pnpm typecheck && pnpm build
```

`pnpm test:db` recreates the database named in `TEST_DATABASE_URL`, applies a small Supabase stub
(`tests/db/supabase-stub.sql`: roles, `auth.users`, `auth.uid()`) and every migration, then checks:

- **Tenant isolation:** Tenant A can't read or write Tenant B's rows; non-members and anon see nothing; suspended tenants lose access.
- **Roles:** staff can't edit settings/UPI or create products; nobody can change their own role; owners can't self-certify WhatsApp as production or write reserved/committed stock directly.
- **Concurrency:** 25 simultaneous requests for the last unit produce exactly one reservation; 30 requests for 10 units produce 10.
- **Reservation lifecycle:** all-or-nothing carts, idempotent hold keys, cut-off/paused/draft rejection, idempotent expiry, reserved→committed without double counting, expired holds revalidated (never silently confirmed), release/cancel, capacity can't drop below what's held.
- **Jobs:** one expiry job per hold, `SKIP LOCKED` claims never overlap, exponential backoff then dead-letter.
- **Checkout (`place_order`):** stock + slot reserved in one transaction, prices snapshotted, 5 identical requests → 1 order, full slots and the last unit can't be oversold under concurrency, wrong tenant/method/cut-off rejected, one customer per phone.
- **Security sweep (`security.test.ts`):** every public table has RLS, anon can't touch any table or app function, every readable table has a row policy, security-definer functions pin `search_path`, and a second tenant's owner and staff can't read, update or delete a single row of another tenant in any `tenant_id` table.
- **Concurrency (`concurrency.test.ts`):** 30 customers racing for 7 units, 10 copies of one order request, parallel approvals of one payment, approve vs reject races, one UTR on two orders, parallel nightly scheduling and duplicate webhook deliveries.
- **Order state machine (`transition_order`):** illegal moves rejected, cancel releases stock and slot, confirm commits exactly once, expired orders are never silently confirmed, expiry is idempotent, staff can read orders but not the customer directory.

## Background jobs

Production needs one of these running:

- `pnpm worker` (or `pnpm worker:prod`, which reads real environment variables instead of `.env.local`): a long-running process on any Node host. Safe to run several.
- or `GET /api/cron/jobs` every minute with `Authorization: Bearer $CRON_SECRET` (Vercel Cron, Supabase Cron + pg_net, or any scheduler).

Either one claims due jobs from `background_jobs` and also sweeps overdue holds, so a lost job can't leave stock reserved.

## Architecture

See [docs/architecture.md](docs/architecture.md) for tenancy, authorization and the stock accounting model.

```
src/
  proxy.ts                 session refresh + signed-out redirect (Next 16 "proxy", formerly middleware)
  lib/auth/context.ts      server-side tenant resolution, requireTenant / requirePlatformAdmin
  lib/supabase/            server (user, RLS) / admin (service role) / browser clients
  lib/validation/          zod schemas shared by actions and tests
  app/(auth)/              login, forgot/reset password
  app/app/                 business dashboard (Overview, Orders, Menu, Inventory, Customers, Settings, Team, Simulator)
  app/api/cron/jobs        job runner endpoint for schedulers
  lib/jobs/runner.ts       job handlers (shared by the cron route and scripts/worker.ts)
  lib/orders.ts            status labels, transition mirror, role → transition permissions
  app/admin/               platform admin (Businesses, onboarding, activation)
supabase/migrations/       schema, RLS, reservation + job functions
tests/db, tests/unit       vitest suites
```
