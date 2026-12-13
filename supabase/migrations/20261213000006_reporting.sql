-- BatchFlow Phase 5: reporting (BRD Module M).
--
-- Every number comes from persisted records. "Confirmed sales" counts only
-- orders whose payment was approved (confirmed and later, not cancelled);
-- orders awaiting payment are reported separately and never as sales.
-- Days are the business's local days (tenant_settings.timezone).

alter table public.tenant_settings
  add column summary_hour smallint not null default 21 check (summary_hour between 0 and 23);

alter table public.whatsapp_accounts
  add column summary_template text check (summary_template is null or summary_template ~ '^[a-z0-9_]{1,512}$');

create table public.daily_summaries (
  tenant_id     uuid not null references public.tenants (id) on delete cascade,
  summary_date  date not null,
  data          jsonb not null,
  generated_at  timestamptz not null default now(),
  delivery      jsonb not null default '{}'::jsonb,
  primary key (tenant_id, summary_date)
);

-- ---------------------------------------------------------------------------
-- report_summary: all report figures for a local date range, as JSON.
-- ---------------------------------------------------------------------------
create or replace function public.report_summary(p_tenant uuid, p_from date, p_to date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_tz     text;
  v_value  public.order_status[] := array['confirmed', 'preparing', 'ready', 'dispatched', 'completed']::public.order_status[];
  v_out    jsonb;
begin
  if p_to < p_from or p_to - p_from > 366 then
    raise exception 'invalid_range: choose up to one year';
  end if;
  select coalesce(timezone, 'Asia/Kolkata') into v_tz from public.tenant_settings where tenant_id = p_tenant;
  v_tz := coalesce(v_tz, 'Asia/Kolkata');

  with o as (
    select o.*, (o.created_at at time zone v_tz)::date as local_date, o.status = any (v_value) as is_value
      from public.orders o
     where o.tenant_id = p_tenant
       and o.created_at >= (p_from::timestamp at time zone v_tz)
       and o.created_at <  ((p_to + 1)::timestamp at time zone v_tz)
  ),
  totals as (
    select
      count(*)                                                        as orders_total,
      count(*) filter (where is_value)                                as orders_confirmed,
      coalesce(sum(total_paise) filter (where is_value), 0)           as sales_paise,
      count(*) filter (where status in ('payment_pending', 'payment_review', 'payment_rejected')) as pending_count,
      coalesce(sum(total_paise) filter (where status in ('payment_pending', 'payment_review', 'payment_rejected')), 0) as pending_paise,
      count(*) filter (where status = 'completed')                    as completed,
      count(*) filter (where status = 'cancelled')                    as cancelled,
      count(*) filter (where status = 'expired')                      as expired,
      count(*) filter (where is_value and fulfilment_method = 'pickup')   as pickup,
      count(*) filter (where is_value and fulfilment_method = 'delivery') as delivery
    from o
  ),
  days as (
    select d::date as day from generate_series(p_from, p_to, interval '1 day') d
  ),
  daily as (
    select d.day,
           count(o.id)                                            as orders,
           count(o.id) filter (where o.is_value)                  as confirmed,
           coalesce(sum(o.total_paise) filter (where o.is_value), 0) as sales_paise
      from days d left join o on o.local_date = d.day
     group by d.day
  ),
  products as (
    select i.product_id, max(i.product_name) as name, sum(i.quantity) as qty, sum(i.line_total_paise) as sales_paise
      from public.order_items i join o on o.id = i.order_id and o.is_value
     where i.tenant_id = p_tenant
     group by i.product_id
  ),
  batches as (
    select b.batch_date, p.name, b.total_capacity, b.reserved_qty, b.committed_qty, b.status
      from public.inventory_batches b join public.products p on p.id = b.product_id
     where b.tenant_id = p_tenant and b.batch_date between p_from and p_to
  ),
  upcoming as (
    select s.method, s.starts_at, s.ends_at, s.capacity, s.committed_count, s.reserved_count
      from public.fulfilment_slots s
     where s.tenant_id = p_tenant and s.slot_date = p_to + 1 and s.committed_count + s.reserved_count > 0
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'timezone', v_tz,
    'orders_total', t.orders_total,
    'orders_confirmed', t.orders_confirmed,
    'sales_paise', t.sales_paise,
    'avg_order_paise', case when t.orders_confirmed > 0 then round(t.sales_paise::numeric / t.orders_confirmed) else 0 end,
    'pending_count', t.pending_count,
    'pending_paise', t.pending_paise,
    'completed', t.completed,
    'cancelled', t.cancelled,
    'expired', t.expired,
    'fulfilment', jsonb_build_object('pickup', t.pickup, 'delivery', t.delivery),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('date', day, 'orders', orders, 'confirmed', confirmed, 'sales_paise', sales_paise) order by day), '[]') from daily),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('product_id', product_id, 'name', name, 'qty', qty, 'sales_paise', sales_paise) order by sales_paise desc, name), '[]') from products),
    'batches', (select coalesce(jsonb_agg(jsonb_build_object('date', batch_date, 'product', name, 'capacity', total_capacity, 'reserved', reserved_qty, 'committed', committed_qty, 'status', status) order by batch_date, name), '[]') from batches),
    'upcoming_slots', (select coalesce(jsonb_agg(jsonb_build_object('method', method, 'starts_at', starts_at, 'ends_at', ends_at, 'capacity', capacity, 'confirmed', committed_count, 'held', reserved_count) order by starts_at), '[]') from upcoming)
  ) into v_out
  from totals t;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------------------
-- Nightly summary scheduling: one job per active tenant per local day at
-- summary_hour (default 9 PM). Inserted with ON CONFLICT DO NOTHING so a
-- finished job is never re-queued; safe to call on every worker loop.
-- ---------------------------------------------------------------------------
create or replace function public.schedule_nightly_summaries()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.background_jobs (tenant_id, job_type, payload, run_at, dedupe_key)
  select t.id, 'report.nightly',
         jsonb_build_object('tenant_id', t.id, 'date', x.local_date),
         (x.local_date::timestamp + make_interval(hours => s.summary_hour)) at time zone s.timezone,
         'report.nightly:' || t.id || ':' || x.local_date
    from public.tenants t
    join public.tenant_settings s on s.tenant_id = t.id
    cross join lateral (select (now() at time zone s.timezone)::date as local_date) x
   where t.status = 'active'
  on conflict (dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.report_summary(uuid, date, date)',
    'public.schedule_nightly_summaries()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

alter table public.daily_summaries enable row level security;
revoke all on public.daily_summaries from anon, authenticated;
grant all on public.daily_summaries to service_role;
create policy daily_summaries_select on public.daily_summaries
  for select to authenticated
  using (private.has_tenant_permission(tenant_id, 'reports.view'));
grant select on public.daily_summaries to authenticated;

grant select (summary_hour) on public.tenant_settings to authenticated;
grant update (summary_hour) on public.tenant_settings to authenticated;
grant select (summary_template) on public.whatsapp_accounts to authenticated;
