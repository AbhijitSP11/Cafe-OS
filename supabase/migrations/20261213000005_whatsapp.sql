-- BatchFlow Phase 4: WhatsApp Cloud API (BRD Module K).
--
-- WhatsApp is a channel, never the source of truth: inbound webhooks are
-- stored first (idempotent on Meta's message id) and processed by the job
-- worker; outbound order notifications are rows in `notifications`, created
-- in the same transaction as the order event and sent with retries.

-- ---------------------------------------------------------------------------
-- One WhatsApp Business phone number per tenant. Tenant routing uses the
-- phone_number_id Meta puts in every webhook. The access token is stored
-- encrypted by the app (AES-256-GCM, key in WHATSAPP_TOKEN_KEY) and is only
-- readable by the service role.
-- ---------------------------------------------------------------------------
create type public.whatsapp_account_status as enum ('pending', 'test', 'production', 'disabled');

create table public.whatsapp_accounts (
  tenant_id            uuid primary key references public.tenants (id) on delete cascade,
  phone_number_id      text not null unique check (phone_number_id ~ '^[0-9]{5,30}$'),
  waba_id              text check (waba_id is null or waba_id ~ '^[0-9]{5,30}$'),
  display_phone        text check (display_phone is null or length(display_phone) <= 30),
  access_token_cipher  text,
  status               public.whatsapp_account_status not null default 'pending',
  -- Approved template used for order updates outside the 24-hour window.
  order_update_template text check (order_update_template is null or order_update_template ~ '^[a-z0-9_]{1,512}$'),
  template_language    text not null default 'en' check (template_language ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create trigger whatsapp_accounts_touch before update on public.whatsapp_accounts
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Inbound webhook events. wa_message_id makes processing idempotent: Meta
-- retries deliveries, and a retried message is stored once.
-- ---------------------------------------------------------------------------
create type public.webhook_event_status as enum ('received', 'processed', 'ignored', 'failed');

create table public.whatsapp_inbound (
  id              bigint generated always as identity primary key,
  tenant_id       uuid not null references public.tenants (id) on delete cascade,
  wa_message_id   text not null unique,
  from_phone      text not null,
  message_type    text not null,
  payload         jsonb not null,
  status          public.webhook_event_status not null default 'received',
  error           text,
  received_at     timestamptz not null default now(),
  processed_at    timestamptz
);
create index whatsapp_inbound_tenant_idx on public.whatsapp_inbound (tenant_id, received_at desc);

-- ---------------------------------------------------------------------------
-- Conversation state per customer phone. Holds the deterministic menu flow
-- (no free-text ordering), the 24-hour service window, and human handoff.
-- ---------------------------------------------------------------------------
create table public.whatsapp_sessions (
  tenant_id        uuid not null references public.tenants (id) on delete cascade,
  phone            text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  state            jsonb not null default '{}'::jsonb,
  last_inbound_at  timestamptz,
  handoff          boolean not null default false,
  handoff_at       timestamptz,
  updated_at       timestamptz not null default now(),
  primary key (tenant_id, phone)
);
create index whatsapp_sessions_handoff_idx on public.whatsapp_sessions (tenant_id) where handoff;
create trigger whatsapp_sessions_touch before update on public.whatsapp_sessions
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Customer consent (BRD Module L). A customer who messages the business has
-- opted in to service messages about their orders (service_opted_in_at);
-- STOP opts them out.
-- ---------------------------------------------------------------------------
alter table public.customers
  add column service_opted_out_at timestamptz;

-- ---------------------------------------------------------------------------
-- Outbound notifications. One row per order update; sent by the worker.
-- ---------------------------------------------------------------------------
create type public.notification_status as enum ('pending', 'sent', 'delivered', 'read', 'failed', 'skipped');

create table public.notifications (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants (id) on delete cascade,
  order_id       uuid,
  phone          text not null,
  kind           text not null,
  channel        text not null default 'whatsapp' check (channel in ('whatsapp')),
  status         public.notification_status not null default 'pending',
  wa_message_id  text unique,
  attempts       integer not null default 0,
  last_error     text,
  created_at     timestamptz not null default now(),
  sent_at        timestamptz,
  status_at      timestamptz,
  foreign key (tenant_id, order_id) references public.orders (tenant_id, id) on delete cascade,
  unique (tenant_id, id)
);
create index notifications_tenant_idx on public.notifications (tenant_id, created_at desc);
create index notifications_order_idx on public.notifications (order_id, created_at);

-- Order events that the customer hears about, and the notification kind.
create or replace function private.notify_order_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind  text;
  v_order record;
  v_id    uuid;
begin
  v_kind := case new.to_status
    when 'confirmed'        then 'order_confirmed'
    when 'payment_rejected' then 'payment_rejected'
    when 'preparing'        then 'order_preparing'
    when 'ready'            then 'order_ready'
    when 'dispatched'       then 'order_dispatched'
    when 'completed'        then 'order_completed'
    when 'cancelled'        then 'order_cancelled'
    when 'expired'          then 'order_expired'
    else null end;
  if v_kind is null then
    return new;
  end if;

  select o.customer_phone, o.source into v_order
    from public.orders o where o.id = new.order_id and o.tenant_id = new.tenant_id;
  -- Only WhatsApp orders get WhatsApp updates; simulator/dashboard orders don't.
  if v_order.source is distinct from 'whatsapp' then
    return new;
  end if;

  insert into public.notifications (tenant_id, order_id, phone, kind)
  values (new.tenant_id, new.order_id, v_order.customer_phone, v_kind)
  returning id into v_id;

  perform public.enqueue_job('notification.send', jsonb_build_object('notification_id', v_id),
    now(), new.tenant_id, 'notification:' || v_id);
  return new;
end;
$$;
revoke all on function private.notify_order_event() from public;

create trigger order_events_notify after insert on public.order_events
  for each row execute function private.notify_order_event();

-- Record a send attempt's outcome. Status callbacks from Meta move a sent
-- notification forward (sent → delivered → read) but never backwards.
create or replace function public.record_notification_status(p_wa_message_id text, p_status text, p_error text default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.notifications
     set status = case
           when p_status = 'failed' then 'failed'::public.notification_status
           when p_status = 'read' then 'read'
           when p_status = 'delivered' and status <> 'read' then 'delivered'
           else status end,
         last_error = coalesce(p_error, last_error),
         status_at = now()
   where wa_message_id = p_wa_message_id;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array['public.record_notification_status(text, text, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- ===========================================================================
-- Row Level Security
-- ===========================================================================
alter table public.whatsapp_accounts enable row level security;
alter table public.whatsapp_inbound  enable row level security;
alter table public.whatsapp_sessions enable row level security;
alter table public.notifications     enable row level security;

revoke all on public.whatsapp_accounts, public.whatsapp_inbound, public.whatsapp_sessions, public.notifications
  from anon, authenticated;
grant all on public.whatsapp_accounts, public.whatsapp_inbound, public.whatsapp_sessions, public.notifications
  to service_role;

-- Owners see their number's status (never the token column).
create policy whatsapp_accounts_select on public.whatsapp_accounts
  for select to authenticated
  using (private.has_tenant_permission(tenant_id, 'settings.manage') or private.is_platform_admin());
grant select (tenant_id, phone_number_id, waba_id, display_phone, status, order_update_template, template_language, created_at, updated_at)
  on public.whatsapp_accounts to authenticated;

-- Notification log is part of the order record.
create policy notifications_select on public.notifications
  for select to authenticated
  using (private.has_tenant_permission(tenant_id, 'orders.view'));
grant select on public.notifications to authenticated;

-- Handoff list for owners/staff who manage orders.
create policy whatsapp_sessions_select on public.whatsapp_sessions
  for select to authenticated
  using (private.has_tenant_permission(tenant_id, 'orders.manage'));
grant select (tenant_id, phone, last_inbound_at, handoff, handoff_at, updated_at) on public.whatsapp_sessions to authenticated;

-- Customers: the new consent column is readable like the rest of the record.
grant select (service_opted_out_at) on public.customers to authenticated;
