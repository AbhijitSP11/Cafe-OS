-- BatchFlow Phase 2 groundwork: products (minimal), production batches,
-- atomic reservations and persistent background jobs.
--
-- Stock accounting model (BRD Module E, §7.2) — one model, used everywhere:
--
--   available = total_capacity - reserved_qty - committed_qty
--
--   reserve   : reserved_qty  += q                 (only if available >= q)
--   confirm   : reserved_qty  -= q, committed_qty += q  (one UPDATE, never twice)
--   expire    : reserved_qty  -= q                 (idempotent)
--   release   : reserved_qty  -= q                 (cancel before confirmation)
--   cancel    : committed_qty -= q                 (cancel after confirmation)
--
-- Concurrency: every capacity change is a single conditional UPDATE on the
-- batch row. Under READ COMMITTED a concurrent UPDATE on the same row waits
-- for the row lock and then re-checks the WHERE clause against the committed
-- row, so two requests for the last unit can never both succeed. A CHECK
-- constraint is the final backstop against negative availability.

create type public.product_status as enum ('draft', 'active', 'paused', 'sold_out', 'archived');
create type public.batch_status as enum ('open', 'paused', 'closed');
create type public.reservation_status as enum
  ('active', 'payment_submitted', 'confirmed', 'expired', 'released', 'cancelled');
create type public.job_status as enum ('queued', 'running', 'succeeded', 'failed', 'dead');

-- ---------------------------------------------------------------------------
-- Products (minimal; Phase 2 adds categories, variants, modifiers, images).
-- ---------------------------------------------------------------------------
create table public.products (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 120),
  description text,
  sku         text,
  price_paise integer not null check (price_paise >= 0),
  status      public.product_status not null default 'draft',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, sku)
);
create index products_tenant_status_idx on public.products (tenant_id, status);
create trigger products_touch before update on public.products
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Production batches: capacity per product per day.
-- ---------------------------------------------------------------------------
create table public.inventory_batches (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null,
  product_id     uuid not null,
  batch_date     date not null,
  total_capacity integer not null check (total_capacity >= 0),
  reserved_qty   integer not null default 0 check (reserved_qty >= 0),
  committed_qty  integer not null default 0 check (committed_qty >= 0),
  opens_at       timestamptz,
  cutoff_at      timestamptz,
  status         public.batch_status not null default 'open',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint inventory_batches_no_oversell
    check (reserved_qty + committed_qty <= total_capacity),
  constraint inventory_batches_window
    check (opens_at is null or cutoff_at is null or opens_at < cutoff_at),
  foreign key (tenant_id, product_id)
    references public.products (tenant_id, id) on delete cascade,
  unique (tenant_id, id),
  unique (product_id, batch_date)
);
create index inventory_batches_tenant_date_idx on public.inventory_batches (tenant_id, batch_date);
create trigger inventory_batches_touch before update on public.inventory_batches
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Reservations. One row per (hold, batch). A "hold" is identified by an
-- idempotency key chosen by the server (e.g. the checkout/order id), so a
-- repeated request returns the same hold instead of reserving twice.
-- order_id is linked once the orders table lands in Phase 2.
-- ---------------------------------------------------------------------------
create table public.inventory_reservations (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete cascade,
  batch_id        uuid not null,
  hold_key        text not null check (length(hold_key) between 8 and 200),
  quantity        integer not null check (quantity > 0),
  status          public.reservation_status not null default 'active',
  expires_at      timestamptz not null,
  confirmed_at    timestamptz,
  closed_at       timestamptz,
  close_reason    text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  foreign key (tenant_id, batch_id)
    references public.inventory_batches (tenant_id, id) on delete cascade,
  unique (tenant_id, hold_key, batch_id)
);
create index inventory_reservations_hold_idx on public.inventory_reservations (tenant_id, hold_key);
create index inventory_reservations_due_idx on public.inventory_reservations (expires_at)
  where status in ('active', 'payment_submitted');
create trigger inventory_reservations_touch before update on public.inventory_reservations
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Persistent, idempotent background jobs (BRD §7.3). Workers claim with
-- FOR UPDATE SKIP LOCKED; dedupe_key prevents duplicate scheduling.
-- ---------------------------------------------------------------------------
create table public.background_jobs (
  id           bigint generated always as identity primary key,
  tenant_id    uuid references public.tenants (id) on delete cascade,
  job_type     text not null,
  payload      jsonb not null default '{}'::jsonb,
  run_at       timestamptz not null default now(),
  status       public.job_status not null default 'queued',
  attempts     integer not null default 0,
  max_attempts integer not null default 8 check (max_attempts > 0),
  locked_by    text,
  locked_at    timestamptz,
  last_error   text,
  dedupe_key   text unique,
  completed_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index background_jobs_ready_idx on public.background_jobs (run_at)
  where status = 'queued';
create index background_jobs_running_idx on public.background_jobs (locked_at)
  where status = 'running';
create trigger background_jobs_touch before update on public.background_jobs
  for each row execute function private.touch_updated_at();

-- ===========================================================================
-- Job queue functions
-- ===========================================================================

-- Schedule (or reschedule) a job. With a dedupe_key, an existing job that
-- has not started is moved to the new run_at instead of duplicated.
create or replace function public.enqueue_job(
  p_job_type   text,
  p_payload    jsonb,
  p_run_at     timestamptz default now(),
  p_tenant     uuid default null,
  p_dedupe_key text default null
) returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.background_jobs (tenant_id, job_type, payload, run_at, dedupe_key)
  values (p_tenant, p_job_type, coalesce(p_payload, '{}'::jsonb), p_run_at, p_dedupe_key)
  on conflict (dedupe_key) do update
    set run_at = excluded.run_at,
        payload = excluded.payload,
        status = case when public.background_jobs.status = 'running'
                      then public.background_jobs.status else 'queued' end,
        attempts = case when public.background_jobs.status in ('succeeded', 'dead', 'failed')
                        then 0 else public.background_jobs.attempts end,
        completed_at = null
  returning id into v_id;
  return v_id;
end;
$$;

-- Claim up to p_limit due jobs. Jobs whose worker died (stale lock) are
-- reclaimed. Each claim increments attempts.
create or replace function public.claim_jobs(
  p_worker       text,
  p_limit        integer default 10,
  p_lock_timeout interval default interval '5 minutes'
) returns setof public.background_jobs
language plpgsql
set search_path = ''
as $$
begin
  return query
  with due as (
    select j.id
    from public.background_jobs j
    where (j.status = 'queued' and j.run_at <= now())
       or (j.status = 'running' and j.locked_at < now() - p_lock_timeout)
    order by j.run_at
    limit greatest(p_limit, 0)
    for update skip locked
  )
  update public.background_jobs j
     set status = 'running',
         locked_by = p_worker,
         locked_at = now(),
         attempts = j.attempts + 1
    from due
   where j.id = due.id
  returning j.*;
end;
$$;

create or replace function public.complete_job(p_job bigint, p_worker text)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.background_jobs
     set status = 'succeeded', completed_at = now(), locked_by = null, locked_at = null, last_error = null
   where id = p_job and status = 'running' and locked_by = p_worker;
  return found;
end;
$$;

-- Exponential backoff: 2^attempts seconds, capped at one hour.
create or replace function public.fail_job(p_job bigint, p_worker text, p_error text)
returns public.job_status
language plpgsql
set search_path = ''
as $$
declare
  v_status public.job_status;
begin
  update public.background_jobs
     set status = case when attempts >= max_attempts then 'dead'::public.job_status
                       else 'queued'::public.job_status end,
         run_at = now() + least(interval '1 hour', make_interval(secs => power(2, attempts)::int)),
         last_error = left(p_error, 4000),
         locked_by = null,
         locked_at = null
   where id = p_job and status = 'running' and locked_by = p_worker
  returning status into v_status;
  return v_status;
end;
$$;

-- ===========================================================================
-- Reservation functions. Called by the server with the service role after it
-- has resolved the tenant itself (from the session or the WhatsApp phone
-- number id). Every statement is scoped by p_tenant.
-- ===========================================================================

-- Reserve several batch lines atomically (all or nothing).
-- p_items: [{"batch_id": "<uuid>", "quantity": 2}, ...]
-- Errors (SQLSTATE P0001, message prefix):
--   invalid_items, batch_unavailable, insufficient_capacity
create or replace function public.reserve_inventory(
  p_tenant      uuid,
  p_hold_key    text,
  p_items       jsonb,
  p_ttl_minutes integer default null
) returns setof public.inventory_reservations
language plpgsql
set search_path = ''
as $$
declare
  v_item       record;
  v_ttl        integer;
  v_expires_at timestamptz;
  v_rows       integer;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'invalid_items: at least one item is required';
  end if;

  -- Serialize concurrent calls with the same hold key so a retried request
  -- can't race its original.
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':' || p_hold_key, 0));

  -- Idempotency: the hold already exists, return it unchanged.
  if exists (select 1 from public.inventory_reservations r
             where r.tenant_id = p_tenant and r.hold_key = p_hold_key) then
    return query select r.* from public.inventory_reservations r
                 where r.tenant_id = p_tenant and r.hold_key = p_hold_key
                 order by r.batch_id;
    return;
  end if;

  select coalesce(p_ttl_minutes, ts.reservation_ttl_minutes, 15)
    into v_ttl
    from public.tenants t
    left join public.tenant_settings ts on ts.tenant_id = t.id
   where t.id = p_tenant and t.status = 'active';
  if v_ttl is null then
    raise exception 'batch_unavailable: business is not accepting orders';
  end if;
  v_expires_at := now() + make_interval(mins => v_ttl);

  -- Lock batches in a stable order (batch_id) to avoid deadlocks between
  -- multi-item carts. Duplicate batch lines are merged.
  for v_item in
    select (e->>'batch_id')::uuid as batch_id, sum((e->>'quantity')::int) as quantity
      from jsonb_array_elements(p_items) e
     group by 1
     order by 1
  loop
    if v_item.batch_id is null or v_item.quantity is null or v_item.quantity <= 0 then
      raise exception 'invalid_items: each item needs batch_id and a positive quantity';
    end if;

    update public.inventory_batches b
       set reserved_qty = b.reserved_qty + v_item.quantity
      from public.products p
     where b.id = v_item.batch_id
       and b.tenant_id = p_tenant
       and p.tenant_id = b.tenant_id and p.id = b.product_id
       and p.status = 'active'
       and b.status = 'open'
       and (b.opens_at is null or b.opens_at <= now())
       and (b.cutoff_at is null or b.cutoff_at > now())
       and b.total_capacity - b.reserved_qty - b.committed_qty >= v_item.quantity;
    get diagnostics v_rows = row_count;

    if v_rows = 0 then
      if exists (
        select 1 from public.inventory_batches b
        join public.products p on p.tenant_id = b.tenant_id and p.id = b.product_id
        where b.id = v_item.batch_id and b.tenant_id = p_tenant
          and p.status = 'active' and b.status = 'open'
          and (b.opens_at is null or b.opens_at <= now())
          and (b.cutoff_at is null or b.cutoff_at > now())
      ) then
        raise exception 'insufficient_capacity: batch % cannot fit %', v_item.batch_id, v_item.quantity;
      else
        raise exception 'batch_unavailable: batch % is not open for ordering', v_item.batch_id;
      end if;
    end if;

    insert into public.inventory_reservations (tenant_id, batch_id, hold_key, quantity, expires_at)
    values (p_tenant, v_item.batch_id, p_hold_key, v_item.quantity, v_expires_at);
  end loop;

  perform public.enqueue_job(
    'reservation.expire',
    jsonb_build_object('tenant_id', p_tenant, 'hold_key', p_hold_key),
    v_expires_at,
    p_tenant,
    'reservation.expire:' || p_tenant || ':' || p_hold_key
  );

  return query select r.* from public.inventory_reservations r
               where r.tenant_id = p_tenant and r.hold_key = p_hold_key
               order by r.batch_id;
end;
$$;

-- Expire every due line of a hold. Safe to run any number of times.
-- Returns the number of lines expired by this call.
create or replace function public.expire_reservations(p_tenant uuid, p_hold_key text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_res   record;
  v_count integer := 0;
begin
  for v_res in
    select r.id, r.batch_id, r.quantity
      from public.inventory_reservations r
     where r.tenant_id = p_tenant and r.hold_key = p_hold_key
       and r.status in ('active', 'payment_submitted')
       and r.expires_at <= now()
     order by r.batch_id
     for update
  loop
    update public.inventory_batches
       set reserved_qty = reserved_qty - v_res.quantity
     where id = v_res.batch_id and tenant_id = p_tenant;

    update public.inventory_reservations
       set status = 'expired', closed_at = now(), close_reason = 'expired'
     where id = v_res.id;

    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Safety-net sweeper for any due holds whose job was lost. Returns lines expired.
create or replace function public.expire_due_reservations(p_limit integer default 500)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_hold  record;
  v_total integer := 0;
begin
  for v_hold in
    select distinct r.tenant_id, r.hold_key
      from public.inventory_reservations r
     where r.status in ('active', 'payment_submitted') and r.expires_at <= now()
     limit p_limit
  loop
    v_total := v_total + public.expire_reservations(v_hold.tenant_id, v_hold.hold_key);
  end loop;
  return v_total;
end;
$$;

-- Customer submitted payment evidence: keep the hold for the owner's review
-- window and move the expiry job accordingly. Only live holds qualify.
create or replace function public.mark_reservations_payment_submitted(
  p_tenant uuid,
  p_hold_key text,
  p_review_minutes integer default 120
) returns timestamptz
language plpgsql
set search_path = ''
as $$
declare
  v_expires_at timestamptz := now() + make_interval(mins => p_review_minutes);
  v_rows integer;
begin
  update public.inventory_reservations
     set status = 'payment_submitted',
         expires_at = greatest(expires_at, v_expires_at)
   where tenant_id = p_tenant and hold_key = p_hold_key
     and status in ('active', 'payment_submitted')
     and expires_at > now();
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'hold_not_active: hold % is not active', p_hold_key;
  end if;

  perform public.enqueue_job(
    'reservation.expire',
    jsonb_build_object('tenant_id', p_tenant, 'hold_key', p_hold_key),
    v_expires_at,
    p_tenant,
    'reservation.expire:' || p_tenant || ':' || p_hold_key
  );
  return v_expires_at;
end;
$$;

-- Confirm a hold (after authorized payment approval). Moves quantity from
-- reserved to committed in one UPDATE per line. If a line has expired, its
-- capacity is revalidated and re-taken only if still available; otherwise
-- the whole confirmation fails (never a silent confirm). Idempotent.
create or replace function public.confirm_reservations(p_tenant uuid, p_hold_key text)
returns setof public.inventory_reservations
language plpgsql
set search_path = ''
as $$
declare
  v_res  record;
  v_rows integer;
  v_seen integer := 0;
begin
  for v_res in
    select r.id, r.batch_id, r.quantity, r.status, r.expires_at
      from public.inventory_reservations r
     where r.tenant_id = p_tenant and r.hold_key = p_hold_key
     order by r.batch_id
     for update
  loop
    v_seen := v_seen + 1;

    if v_res.status = 'confirmed' then
      continue;
    elsif v_res.status in ('released', 'cancelled') then
      raise exception 'hold_closed: hold % was %', p_hold_key, v_res.status;
    elsif v_res.status in ('active', 'payment_submitted') and v_res.expires_at > now() then
      update public.inventory_batches
         set reserved_qty = reserved_qty - v_res.quantity,
             committed_qty = committed_qty + v_res.quantity
       where id = v_res.batch_id and tenant_id = p_tenant;
    else
      -- Expired (or due but not yet swept): give the reserved units back
      -- first if they are still counted, then revalidate availability.
      if v_res.status in ('active', 'payment_submitted') then
        update public.inventory_batches
           set reserved_qty = reserved_qty - v_res.quantity
         where id = v_res.batch_id and tenant_id = p_tenant;
      end if;

      update public.inventory_batches b
         set committed_qty = b.committed_qty + v_res.quantity
       where b.id = v_res.batch_id and b.tenant_id = p_tenant
         and b.status <> 'closed'
         and b.total_capacity - b.reserved_qty - b.committed_qty >= v_res.quantity;
      get diagnostics v_rows = row_count;
      if v_rows = 0 then
        raise exception 'capacity_unavailable: hold % expired and batch % no longer has % available',
          p_hold_key, v_res.batch_id, v_res.quantity;
      end if;
    end if;

    update public.inventory_reservations
       set status = 'confirmed', confirmed_at = now(), closed_at = null, close_reason = null
     where id = v_res.id;
  end loop;

  if v_seen = 0 then
    raise exception 'hold_not_found: hold % does not exist', p_hold_key;
  end if;

  -- The hold no longer needs an expiry run.
  update public.background_jobs
     set status = 'succeeded', completed_at = now()
   where dedupe_key = 'reservation.expire:' || p_tenant || ':' || p_hold_key
     and status = 'queued';

  return query select r.* from public.inventory_reservations r
               where r.tenant_id = p_tenant and r.hold_key = p_hold_key
               order by r.batch_id;
end;
$$;

-- Release a hold: unconfirmed lines return reserved units, confirmed lines
-- return committed units. Idempotent. Returns lines changed.
create or replace function public.release_reservations(
  p_tenant uuid,
  p_hold_key text,
  p_reason text default 'released'
) returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_res   record;
  v_count integer := 0;
begin
  for v_res in
    select r.id, r.batch_id, r.quantity, r.status
      from public.inventory_reservations r
     where r.tenant_id = p_tenant and r.hold_key = p_hold_key
       and r.status in ('active', 'payment_submitted', 'confirmed')
     order by r.batch_id
     for update
  loop
    if v_res.status = 'confirmed' then
      update public.inventory_batches
         set committed_qty = committed_qty - v_res.quantity
       where id = v_res.batch_id and tenant_id = p_tenant;
      update public.inventory_reservations
         set status = 'cancelled', closed_at = now(), close_reason = p_reason
       where id = v_res.id;
    else
      update public.inventory_batches
         set reserved_qty = reserved_qty - v_res.quantity
       where id = v_res.batch_id and tenant_id = p_tenant;
      update public.inventory_reservations
         set status = 'released', closed_at = now(), close_reason = p_reason
       where id = v_res.id;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Owner capacity change. Refuses to drop below what is already held, so
-- existing reservations and confirmed orders are never silently invalidated.
create or replace function public.set_batch_capacity(p_tenant uuid, p_batch uuid, p_capacity integer)
returns public.inventory_batches
language plpgsql
set search_path = ''
as $$
declare
  v_batch public.inventory_batches;
begin
  update public.inventory_batches
     set total_capacity = p_capacity
   where id = p_batch and tenant_id = p_tenant
     and p_capacity >= reserved_qty + committed_qty
  returning * into v_batch;
  if v_batch.id is null then
    raise exception 'capacity_below_held: capacity cannot be lower than reserved + committed units';
  end if;
  return v_batch;
end;
$$;

-- Lock all of these down to the service role.
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.enqueue_job(text, jsonb, timestamptz, uuid, text)',
    'public.claim_jobs(text, integer, interval)',
    'public.complete_job(bigint, text)',
    'public.fail_job(bigint, text, text)',
    'public.reserve_inventory(uuid, text, jsonb, integer)',
    'public.expire_reservations(uuid, text)',
    'public.expire_due_reservations(integer)',
    'public.mark_reservations_payment_submitted(uuid, text, integer)',
    'public.confirm_reservations(uuid, text)',
    'public.release_reservations(uuid, text, text)',
    'public.set_batch_capacity(uuid, uuid, integer)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- ===========================================================================
-- Row Level Security
-- ===========================================================================
alter table public.products               enable row level security;
alter table public.inventory_batches      enable row level security;
alter table public.inventory_reservations enable row level security;
alter table public.background_jobs        enable row level security;

create policy products_select on public.products
  for select to authenticated
  using ((select private.is_tenant_member(tenant_id)));
create policy products_insert on public.products
  for insert to authenticated
  with check ((select private.has_tenant_permission(tenant_id, 'menu.manage')));
create policy products_update on public.products
  for update to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'menu.manage')))
  with check ((select private.has_tenant_permission(tenant_id, 'menu.manage')));

create policy inventory_batches_select on public.inventory_batches
  for select to authenticated
  using ((select private.is_tenant_member(tenant_id)));
create policy inventory_batches_insert on public.inventory_batches
  for insert to authenticated
  with check ((select private.has_tenant_permission(tenant_id, 'inventory.manage'))
              and reserved_qty = 0 and committed_qty = 0);
create policy inventory_batches_update on public.inventory_batches
  for update to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'inventory.manage')))
  with check ((select private.has_tenant_permission(tenant_id, 'inventory.manage')));

create policy inventory_reservations_select on public.inventory_reservations
  for select to authenticated
  using ((select private.is_tenant_member(tenant_id)));

create policy background_jobs_select on public.background_jobs
  for select to authenticated
  using ((select private.is_platform_admin()));

revoke all on public.products, public.inventory_batches,
  public.inventory_reservations, public.background_jobs from anon;
revoke insert, update, delete on public.products, public.inventory_batches,
  public.inventory_reservations, public.background_jobs from authenticated;

grant select on public.products, public.inventory_batches,
  public.inventory_reservations, public.background_jobs to authenticated;
grant insert (tenant_id, name, description, sku, price_paise, status)
  on public.products to authenticated;
grant update (name, description, sku, price_paise, status, updated_at)
  on public.products to authenticated;
-- Owners never touch reserved_qty / committed_qty / total_capacity directly:
-- capacity changes go through set_batch_capacity on the server.
grant insert (tenant_id, product_id, batch_date, total_capacity, opens_at, cutoff_at, status)
  on public.inventory_batches to authenticated;
grant update (opens_at, cutoff_at, status, updated_at)
  on public.inventory_batches to authenticated;
