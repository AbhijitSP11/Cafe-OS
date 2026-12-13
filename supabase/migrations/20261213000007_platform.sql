-- BatchFlow Phase 6: SaaS administration (BRD 3.1, Phase 6).
--
-- Plans and subscriptions are managed by the platform admin. Billing is manual
-- for the MVP (no payment gateway): the admin records the plan, status and
-- period; plan prices are placeholders until Viora Tech sets them. Usage and
-- health figures come from persisted records only, through service-role RPCs
-- that the app calls after checking for a platform admin.

create type public.subscription_status as enum ('trialing', 'active', 'past_due', 'cancelled');

create table public.plans (
  code              text primary key check (code ~ '^[a-z0-9_]{2,32}$'),
  name              text not null check (length(name) between 1 and 60),
  price_paise       integer not null default 0 check (price_paise >= 0),
  orders_per_month  integer check (orders_per_month is null or orders_per_month > 0),
  staff_seats       integer check (staff_seats is null or staff_seats > 0),
  description       text check (description is null or length(description) <= 300),
  is_active         boolean not null default true,
  sort              smallint not null default 0,
  updated_at        timestamptz not null default now()
);
create trigger plans_touch before update on public.plans
  for each row execute function private.touch_updated_at();

-- Placeholder prices (paise) and limits; edit them on /admin/subscriptions.
insert into public.plans (code, name, price_paise, orders_per_month, staff_seats, description, sort) values
  ('trial',   'Trial',   0,      150,  2,    'Free trial while the business sets up and tests ordering.', 0),
  ('starter', 'Starter', 99900,  500,  3,    'Placeholder price. One kitchen, WhatsApp ordering, reports.', 1),
  ('growth',  'Growth',  249900, 2000, 8,    'Placeholder price. Higher order volume and more staff.', 2),
  ('scale',   'Scale',   499900, null, null, 'Placeholder price. Unlimited orders and staff.', 3);

create table public.subscriptions (
  tenant_id             uuid primary key references public.tenants (id) on delete cascade,
  plan_code             text not null references public.plans (code),
  status                public.subscription_status not null default 'trialing',
  trial_ends_at         date,
  current_period_start  date,
  current_period_end    date,
  billing_note          text check (billing_note is null or length(billing_note) <= 500),
  updated_by            uuid references auth.users (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (current_period_end is null or current_period_start is null or current_period_end >= current_period_start)
);
create trigger subscriptions_touch before update on public.subscriptions
  for each row execute function private.touch_updated_at();

-- Singleton platform settings.
create table public.platform_settings (
  id                  boolean primary key default true check (id),
  support_email       text check (support_email is null or support_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  support_phone       text check (support_phone is null or support_phone ~ '^\+?[0-9 ]{8,20}$'),
  default_trial_days  smallint not null default 14 check (default_trial_days between 0 and 90),
  default_plan_code   text not null default 'trial' references public.plans (code),
  updated_at          timestamptz not null default now()
);
insert into public.platform_settings (id) values (true);
create trigger platform_settings_touch before update on public.platform_settings
  for each row execute function private.touch_updated_at();

-- Every business starts on the default plan's trial.
create or replace function private.start_trial()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan text;
  v_days smallint;
begin
  select default_plan_code, default_trial_days into v_plan, v_days from public.platform_settings where id;
  insert into public.subscriptions (tenant_id, plan_code, status, trial_ends_at)
  values (new.id, coalesce(v_plan, 'trial'), 'trialing', current_date + coalesce(v_days, 14))
  on conflict (tenant_id) do nothing;
  return new;
end;
$$;
revoke all on function private.start_trial() from public;

create trigger tenants_start_trial after insert on public.tenants
  for each row execute function private.start_trial();

insert into public.subscriptions (tenant_id, plan_code, status, trial_ends_at)
select t.id, 'trial', 'trialing', current_date + 14 from public.tenants t
on conflict (tenant_id) do nothing;

-- ---------------------------------------------------------------------------
-- RLS: platform admins read everything here; owners read their own plan.
-- All writes go through the server (service role) after an admin check.
-- ---------------------------------------------------------------------------
alter table public.plans             enable row level security;
alter table public.subscriptions     enable row level security;
alter table public.platform_settings enable row level security;

revoke all on public.plans, public.subscriptions, public.platform_settings from anon, authenticated;
grant select on public.plans, public.subscriptions, public.platform_settings to authenticated;

create policy plans_select on public.plans for select to authenticated
  using (is_active or (select private.is_platform_admin()));

create policy subscriptions_select on public.subscriptions for select to authenticated
  using ((select private.is_platform_admin()) or private.has_tenant_permission(tenant_id, 'settings.manage'));

create policy platform_settings_select on public.platform_settings for select to authenticated
  using ((select private.is_platform_admin()));

-- ---------------------------------------------------------------------------
-- platform_usage: per-business activity for a date range (IST days).
-- ---------------------------------------------------------------------------
create or replace function public.platform_usage(p_from date, p_to date)
returns table (
  tenant_id            uuid,
  orders               bigint,
  confirmed_orders     bigint,
  confirmed_sales_paise bigint,
  new_customers        bigint,
  inbound_messages     bigint,
  notifications_sent   bigint,
  notifications_failed bigint,
  active_members       bigint
)
language sql
stable
set search_path = ''
as $$
  with bounds as (
    select (p_from::timestamp at time zone 'Asia/Kolkata') as lo,
           ((p_to + 1)::timestamp at time zone 'Asia/Kolkata') as hi
  )
  select
    t.id,
    (select count(*) from public.orders o, bounds b
      where o.tenant_id = t.id and o.created_at >= b.lo and o.created_at < b.hi),
    (select count(*) from public.orders o, bounds b
      where o.tenant_id = t.id and o.created_at >= b.lo and o.created_at < b.hi
        and o.status in ('confirmed', 'preparing', 'ready', 'dispatched', 'completed')),
    (select coalesce(sum(o.total_paise), 0)::bigint from public.orders o, bounds b
      where o.tenant_id = t.id and o.created_at >= b.lo and o.created_at < b.hi
        and o.status in ('confirmed', 'preparing', 'ready', 'dispatched', 'completed')),
    (select count(*) from public.customers c, bounds b
      where c.tenant_id = t.id and c.created_at >= b.lo and c.created_at < b.hi),
    (select count(*) from public.whatsapp_inbound w, bounds b
      where w.tenant_id = t.id and w.received_at >= b.lo and w.received_at < b.hi),
    (select count(*) from public.notifications n, bounds b
      where n.tenant_id = t.id and n.created_at >= b.lo and n.created_at < b.hi
        and n.status in ('sent', 'delivered', 'read')),
    (select count(*) from public.notifications n, bounds b
      where n.tenant_id = t.id and n.created_at >= b.lo and n.created_at < b.hi
        and n.status = 'failed'),
    (select count(*) from public.tenant_users tu where tu.tenant_id = t.id and tu.status = 'active')
  from public.tenants t
  where p_to >= p_from and p_to - p_from <= 366;
$$;

-- ---------------------------------------------------------------------------
-- platform_health: queue and delivery health for monitoring.
-- ---------------------------------------------------------------------------
create or replace function public.platform_health()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'checked_at', now(),
    'jobs_queued', (select count(*) from public.background_jobs where status = 'queued'),
    'jobs_due', (select count(*) from public.background_jobs where status = 'queued' and run_at <= now()),
    'jobs_running', (select count(*) from public.background_jobs where status = 'running'),
    'jobs_failed', (select count(*) from public.background_jobs where status = 'failed'),
    'jobs_dead_24h', (select count(*) from public.background_jobs where status = 'dead' and updated_at > now() - interval '24 hours'),
    'oldest_due_seconds', (select coalesce(extract(epoch from now() - min(run_at)), 0)::integer
                             from public.background_jobs where status = 'queued' and run_at <= now()),
    'stuck_running', (select count(*) from public.background_jobs where status = 'running' and locked_at < now() - interval '10 minutes'),
    'last_job_completed_at', (select max(completed_at) from public.background_jobs),
    'notifications_failed_24h', (select count(*) from public.notifications where status = 'failed' and created_at > now() - interval '24 hours'),
    'inbound_failed_24h', (select count(*) from public.whatsapp_inbound where status = 'failed' and received_at > now() - interval '24 hours')
  );
$$;

revoke all on function public.platform_usage(date, date) from public, anon, authenticated;
revoke all on function public.platform_health() from public, anon, authenticated;
grant execute on function public.platform_usage(date, date) to service_role;
grant execute on function public.platform_health() to service_role;

-- ---------------------------------------------------------------------------
-- Concurrency fix found by tests/db/concurrency.test.ts: two orders submitting
-- the same UTR at the same moment couldn't see each other, so neither was
-- flagged as a duplicate. Serialise submissions per (tenant, UTR) and flag at
-- insert time. (Verification was already safe: one verified UTR per tenant.)
-- ---------------------------------------------------------------------------
create or replace function private.flag_duplicate_utr()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('utr:' || new.tenant_id::text || ':' || new.utr, 0));
  if new.duplicate_of_order_id is null then
    select s.order_id into new.duplicate_of_order_id
    from public.payment_submissions s
    where s.tenant_id = new.tenant_id and s.utr = new.utr and s.order_id <> new.order_id
    order by s.submitted_at
    limit 1;
  end if;
  return new;
end;
$$;
revoke all on function private.flag_duplicate_utr() from public;

create trigger payment_submissions_flag_duplicate before insert on public.payment_submissions
  for each row execute function private.flag_duplicate_utr();
