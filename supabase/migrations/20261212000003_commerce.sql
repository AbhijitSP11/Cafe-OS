-- BatchFlow Phase 2: menu, fulfilment slots, customers, orders.
--
-- Orders are created only by public.place_order (service role), which in a
-- single transaction: upserts the customer, reserves batch capacity
-- (reserve_inventory), reserves one unit of slot capacity, snapshots prices
-- and writes the order + items + events. Re-sending the same idempotency key
-- returns the existing order.
--
-- Status changes go only through public.transition_order, which checks the
-- allowed-transition table and applies stock side effects in the same
-- transaction. Payment status is a separate column (BRD Module H).

create type public.fulfilment_method as enum ('pickup', 'delivery');
create type public.order_status as enum (
  'draft', 'reserved', 'payment_pending', 'payment_review', 'confirmed',
  'preparing', 'ready', 'dispatched', 'completed', 'cancelled', 'expired',
  'payment_rejected'
);
create type public.payment_status as enum (
  'not_initiated', 'awaiting_submission', 'submitted', 'under_review',
  'verified', 'rejected', 'refunded'
);
create type public.order_actor as enum ('customer', 'owner', 'staff', 'system', 'platform');

-- ---------------------------------------------------------------------------
-- Menu
-- ---------------------------------------------------------------------------
create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  name       text not null check (length(trim(name)) between 1 and 60),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);

alter table public.products
  add column category_id uuid,
  add column image_url text check (image_url is null or image_url ~ '^https://'),
  add column prep_instructions text check (prep_instructions is null or length(prep_instructions) <= 1000),
  add column sort_order integer not null default 0,
  add constraint products_category_fk foreign key (tenant_id, category_id)
    references public.categories (tenant_id, id) on delete set null (category_id);

-- ---------------------------------------------------------------------------
-- Fulfilment slots (BRD Module I: "delivery_slots"), independent of batches.
-- ---------------------------------------------------------------------------
create type public.slot_status as enum ('open', 'paused', 'closed');

create table public.fulfilment_slots (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id) on delete cascade,
  method          public.fulfilment_method not null,
  slot_date       date not null,
  starts_at       timestamptz not null,
  ends_at         timestamptz not null,
  capacity        integer not null check (capacity >= 0),
  reserved_count  integer not null default 0 check (reserved_count >= 0),
  committed_count integer not null default 0 check (committed_count >= 0),
  cutoff_at       timestamptz,
  status          public.slot_status not null default 'open',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint fulfilment_slots_no_overbook check (reserved_count + committed_count <= capacity),
  constraint fulfilment_slots_window check (starts_at < ends_at),
  unique (tenant_id, id)
);
create index fulfilment_slots_tenant_date_idx on public.fulfilment_slots (tenant_id, slot_date, method);
create trigger fulfilment_slots_touch before update on public.fulfilment_slots
  for each row execute function private.touch_updated_at();

create table public.slot_reservations (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete cascade,
  slot_id      uuid not null,
  hold_key     text not null,
  status       public.reservation_status not null default 'active',
  expires_at   timestamptz not null,
  confirmed_at timestamptz,
  closed_at    timestamptz,
  close_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  foreign key (tenant_id, slot_id) references public.fulfilment_slots (tenant_id, id) on delete cascade,
  unique (tenant_id, hold_key)
);
create trigger slot_reservations_touch before update on public.slot_reservations
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Customers (per tenant; one record per phone number)
-- ---------------------------------------------------------------------------
create table public.customers (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id) on delete cascade,
  phone             text not null check (phone ~ '^\+[1-9][0-9]{9,14}$'),
  name              text check (name is null or length(name) <= 120),
  notes             text check (notes is null or length(notes) <= 2000),
  preferred_method  public.fulfilment_method,
  last_address      text,
  service_opted_in_at timestamptz,
  marketing_opted_in_at timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, phone)
);
create trigger customers_touch before update on public.customers
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------
create table public.tenant_counters (
  tenant_id         uuid primary key references public.tenants (id) on delete cascade,
  last_order_number integer not null default 1000
);

create table public.orders (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id) on delete cascade,
  order_number       integer not null,
  hold_key           text not null,
  customer_id        uuid not null,
  customer_name      text,
  customer_phone     text not null,
  status             public.order_status not null,
  payment_status     public.payment_status not null default 'awaiting_submission',
  fulfilment_method  public.fulfilment_method not null,
  slot_id            uuid not null,
  slot_starts_at     timestamptz not null,
  slot_ends_at       timestamptz not null,
  delivery_address   text,
  customer_notes     text check (customer_notes is null or length(customer_notes) <= 500),
  subtotal_paise     integer not null check (subtotal_paise >= 0),
  delivery_fee_paise integer not null default 0 check (delivery_fee_paise >= 0),
  total_paise        integer not null check (total_paise >= 0),
  expires_at         timestamptz,
  confirmed_at       timestamptz,
  cancel_reason      text,
  source             text not null default 'whatsapp' check (source in ('whatsapp', 'simulator', 'dashboard')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  foreign key (tenant_id, customer_id) references public.customers (tenant_id, id),
  foreign key (tenant_id, slot_id) references public.fulfilment_slots (tenant_id, id),
  constraint orders_delivery_address check (fulfilment_method = 'pickup' or delivery_address is not null),
  constraint orders_total check (total_paise = subtotal_paise + delivery_fee_paise),
  unique (tenant_id, id),
  unique (tenant_id, order_number),
  unique (tenant_id, hold_key)
);
create index orders_tenant_created_idx on public.orders (tenant_id, created_at desc);
create index orders_tenant_status_idx on public.orders (tenant_id, status);
create index orders_customer_idx on public.orders (tenant_id, customer_id, created_at desc);
create trigger orders_touch before update on public.orders
  for each row execute function private.touch_updated_at();

create table public.order_items (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null,
  order_id         uuid not null,
  product_id       uuid not null,
  batch_id         uuid not null,
  product_name     text not null,
  unit_price_paise integer not null check (unit_price_paise >= 0),
  quantity         integer not null check (quantity > 0),
  line_total_paise integer not null,
  prep_instructions text,
  constraint order_items_total check (line_total_paise = unit_price_paise * quantity),
  foreign key (tenant_id, order_id) references public.orders (tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references public.products (tenant_id, id),
  foreign key (tenant_id, batch_id) references public.inventory_batches (tenant_id, id)
);
create index order_items_order_idx on public.order_items (order_id);

create table public.order_events (
  id            bigint generated always as identity primary key,
  tenant_id     uuid not null,
  order_id      uuid not null,
  from_status   public.order_status,
  to_status     public.order_status not null,
  actor_type    public.order_actor not null,
  actor_user_id uuid references auth.users (id) on delete set null,
  note          text,
  created_at    timestamptz not null default now(),
  foreign key (tenant_id, order_id) references public.orders (tenant_id, id) on delete cascade
);
create index order_events_order_idx on public.order_events (order_id, created_at);

-- Allowed transitions (BRD §7.1). Anything not listed is rejected.
create table public.order_transitions (
  from_status public.order_status not null,
  to_status   public.order_status not null,
  primary key (from_status, to_status)
);
insert into public.order_transitions (from_status, to_status) values
  ('draft', 'reserved'),
  ('reserved', 'payment_pending'), ('reserved', 'expired'), ('reserved', 'cancelled'),
  ('payment_pending', 'payment_review'), ('payment_pending', 'expired'), ('payment_pending', 'cancelled'),
  ('payment_review', 'confirmed'), ('payment_review', 'payment_rejected'), ('payment_review', 'cancelled'),
  ('payment_rejected', 'payment_review'), ('payment_rejected', 'cancelled'),
  ('confirmed', 'preparing'), ('confirmed', 'cancelled'),
  ('preparing', 'ready'),
  ('ready', 'dispatched'), ('ready', 'completed'),
  ('dispatched', 'completed');

-- ===========================================================================
-- Slot hold helpers (mirror the inventory accounting model)
-- ===========================================================================

create or replace function private.expire_slot_hold(p_tenant uuid, p_hold_key text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_res record;
begin
  select id, slot_id into v_res
    from public.slot_reservations
   where tenant_id = p_tenant and hold_key = p_hold_key
     and status in ('active', 'payment_submitted') and expires_at <= now()
   for update;
  if v_res.id is null then return 0; end if;
  update public.fulfilment_slots set reserved_count = reserved_count - 1
   where id = v_res.slot_id and tenant_id = p_tenant;
  update public.slot_reservations set status = 'expired', closed_at = now(), close_reason = 'expired'
   where id = v_res.id;
  return 1;
end;
$$;

create or replace function private.release_slot_hold(p_tenant uuid, p_hold_key text, p_reason text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_res record;
begin
  select id, slot_id, status into v_res
    from public.slot_reservations
   where tenant_id = p_tenant and hold_key = p_hold_key
     and status in ('active', 'payment_submitted', 'confirmed')
   for update;
  if v_res.id is null then return 0; end if;
  if v_res.status = 'confirmed' then
    update public.fulfilment_slots set committed_count = committed_count - 1
     where id = v_res.slot_id and tenant_id = p_tenant;
    update public.slot_reservations set status = 'cancelled', closed_at = now(), close_reason = p_reason
     where id = v_res.id;
  else
    update public.fulfilment_slots set reserved_count = reserved_count - 1
     where id = v_res.slot_id and tenant_id = p_tenant;
    update public.slot_reservations set status = 'released', closed_at = now(), close_reason = p_reason
     where id = v_res.id;
  end if;
  return 1;
end;
$$;

-- Same revalidation rule as confirm_reservations.
create or replace function private.confirm_slot_hold(p_tenant uuid, p_hold_key text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_res  record;
  v_rows integer;
begin
  select id, slot_id, status, expires_at into v_res
    from public.slot_reservations
   where tenant_id = p_tenant and hold_key = p_hold_key
   for update;
  if v_res.id is null then
    raise exception 'hold_not_found: no slot hold for %', p_hold_key;
  elsif v_res.status = 'confirmed' then
    return;
  elsif v_res.status in ('released', 'cancelled') then
    raise exception 'hold_closed: slot hold % was %', p_hold_key, v_res.status;
  elsif v_res.status in ('active', 'payment_submitted') and v_res.expires_at > now() then
    update public.fulfilment_slots
       set reserved_count = reserved_count - 1, committed_count = committed_count + 1
     where id = v_res.slot_id and tenant_id = p_tenant;
  else
    if v_res.status in ('active', 'payment_submitted') then
      update public.fulfilment_slots set reserved_count = reserved_count - 1
       where id = v_res.slot_id and tenant_id = p_tenant;
    end if;
    update public.fulfilment_slots s
       set committed_count = s.committed_count + 1
     where s.id = v_res.slot_id and s.tenant_id = p_tenant and s.status <> 'closed'
       and s.capacity - s.reserved_count - s.committed_count >= 1;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'capacity_unavailable: slot for hold % is now full', p_hold_key;
    end if;
  end if;
  update public.slot_reservations
     set status = 'confirmed', confirmed_at = now(), closed_at = null, close_reason = null
   where id = v_res.id;
end;
$$;

revoke all on function private.expire_slot_hold(uuid, text) from public;
revoke all on function private.release_slot_hold(uuid, text, text) from public;
revoke all on function private.confirm_slot_hold(uuid, text) from public;
grant execute on function private.expire_slot_hold(uuid, text) to service_role;
grant execute on function private.release_slot_hold(uuid, text, text) to service_role;
grant execute on function private.confirm_slot_hold(uuid, text) to service_role;

-- ===========================================================================
-- place_order
-- ===========================================================================
-- p_customer: {"phone": "+919800000001", "name": "Asha"}
-- p_items:    [{"product_id": "<uuid>", "quantity": 2}, ...]
-- Errors (message prefix): invalid_order, business_closed, method_disabled,
--   slot_unavailable, product_unavailable, insufficient_capacity, batch_unavailable
create or replace function public.place_order(
  p_tenant          uuid,
  p_idempotency_key text,
  p_customer        jsonb,
  p_items           jsonb,
  p_method          public.fulfilment_method,
  p_slot_id         uuid,
  p_address         text default null,
  p_notes           text default null,
  p_source          text default 'whatsapp'
) returns public.orders
language plpgsql
set search_path = ''
as $$
declare
  v_order     public.orders;
  v_settings  public.tenant_settings;
  v_slot      public.fulfilment_slots;
  v_customer  uuid;
  v_phone     text := p_customer->>'phone';
  v_name      text := nullif(trim(p_customer->>'name'), '');
  v_items     jsonb := '[]'::jsonb;
  v_row       jsonb;
  v_line      record;
  v_subtotal  integer := 0;
  v_fee       integer := 0;
  v_number    integer;
  v_expires   timestamptz;
begin
  if p_idempotency_key is null or length(p_idempotency_key) < 8 then
    raise exception 'invalid_order: idempotency key required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':order:' || p_idempotency_key, 0));

  select * into v_order from public.orders where tenant_id = p_tenant and hold_key = p_idempotency_key;
  if v_order.id is not null then
    return v_order;
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 30 then
    raise exception 'invalid_order: between 1 and 30 items required';
  end if;
  if v_phone is null or v_phone !~ '^\+[1-9][0-9]{9,14}$' then
    raise exception 'invalid_order: customer phone must be in +<country><number> format';
  end if;

  select ts.* into v_settings
    from public.tenants t join public.tenant_settings ts on ts.tenant_id = t.id
   where t.id = p_tenant and t.status = 'active';
  if v_settings.tenant_id is null then
    raise exception 'business_closed: business is not accepting orders';
  end if;
  if (p_method = 'pickup' and not v_settings.pickup_enabled)
     or (p_method = 'delivery' and not v_settings.delivery_enabled) then
    raise exception 'method_disabled: % is not offered', p_method;
  end if;
  if p_method = 'delivery' and nullif(trim(coalesce(p_address, '')), '') is null then
    raise exception 'invalid_order: delivery address required';
  end if;

  -- Reserve one unit of slot capacity atomically.
  update public.fulfilment_slots s
     set reserved_count = s.reserved_count + 1
   where s.id = p_slot_id and s.tenant_id = p_tenant and s.method = p_method
     and s.status = 'open'
     and (s.cutoff_at is null or s.cutoff_at > now())
     and s.ends_at > now()
     and s.capacity - s.reserved_count - s.committed_count >= 1
  returning * into v_slot;
  if v_slot.id is null then
    raise exception 'slot_unavailable: that slot is full or closed';
  end if;

  -- Resolve each product to its batch for the slot's date, snapshot price.
  for v_line in
    select (e->>'product_id')::uuid as product_id, sum((e->>'quantity')::int)::int as quantity
      from jsonb_array_elements(p_items) e
     group by 1
  loop
    if v_line.product_id is null or v_line.quantity is null or v_line.quantity <= 0 or v_line.quantity > 50 then
      raise exception 'invalid_order: each item needs product_id and a quantity between 1 and 50';
    end if;
    select jsonb_build_object(
             'product_id', p.id, 'batch_id', b.id, 'quantity', v_line.quantity,
             'name', p.name, 'price', p.price_paise, 'prep', p.prep_instructions)
      into strict v_row
      from public.products p
      join public.inventory_batches b
        on b.tenant_id = p.tenant_id and b.product_id = p.id and b.batch_date = v_slot.slot_date
     where p.id = v_line.product_id and p.tenant_id = p_tenant and p.status = 'active';
    v_subtotal := v_subtotal + (v_row->>'price')::int * v_line.quantity;
    v_items := v_items || jsonb_build_array(v_row);
  end loop;

  -- Reserve batch capacity (all-or-nothing; raises on shortage or cut-off).
  perform public.reserve_inventory(
    p_tenant, p_idempotency_key,
    (select jsonb_agg(jsonb_build_object('batch_id', i->>'batch_id', 'quantity', (i->>'quantity')::int)) from jsonb_array_elements(v_items) i),
    v_settings.reservation_ttl_minutes);

  select min(expires_at) into v_expires
    from public.inventory_reservations where tenant_id = p_tenant and hold_key = p_idempotency_key;

  insert into public.slot_reservations (tenant_id, slot_id, hold_key, expires_at)
  values (p_tenant, v_slot.id, p_idempotency_key, v_expires);

  -- Customer (one per phone per tenant). Ordering counts as service opt-in.
  insert into public.customers (tenant_id, phone, name, preferred_method, last_address, service_opted_in_at)
  values (p_tenant, v_phone, v_name, p_method, nullif(trim(coalesce(p_address, '')), ''), now())
  on conflict (tenant_id, phone) do update
    set name = coalesce(excluded.name, public.customers.name),
        preferred_method = excluded.preferred_method,
        last_address = coalesce(excluded.last_address, public.customers.last_address),
        service_opted_in_at = coalesce(public.customers.service_opted_in_at, excluded.service_opted_in_at)
  returning id into v_customer;

  insert into public.tenant_counters (tenant_id) values (p_tenant) on conflict do nothing;
  update public.tenant_counters set last_order_number = last_order_number + 1
   where tenant_id = p_tenant returning last_order_number into v_number;

  if p_method = 'delivery' then
    v_fee := v_settings.delivery_fee_paise;
  end if;

  insert into public.orders (
    tenant_id, order_number, hold_key, customer_id, customer_name, customer_phone,
    status, payment_status, fulfilment_method, slot_id, slot_starts_at, slot_ends_at,
    delivery_address, customer_notes, subtotal_paise, delivery_fee_paise, total_paise,
    expires_at, source)
  values (
    p_tenant, v_number, p_idempotency_key, v_customer, v_name, v_phone,
    'payment_pending', 'awaiting_submission', p_method, v_slot.id, v_slot.starts_at, v_slot.ends_at,
    case when p_method = 'delivery' then trim(p_address) end,
    nullif(left(trim(coalesce(p_notes, '')), 500), ''),
    v_subtotal, v_fee, v_subtotal + v_fee, v_expires, p_source)
  returning * into v_order;

  insert into public.order_items (tenant_id, order_id, product_id, batch_id, product_name,
                                  unit_price_paise, quantity, line_total_paise, prep_instructions)
  select p_tenant, v_order.id, (i->>'product_id')::uuid, (i->>'batch_id')::uuid, i->>'name',
         (i->>'price')::int, (i->>'quantity')::int, (i->>'price')::int * (i->>'quantity')::int, i->>'prep'
    from jsonb_array_elements(v_items) i;

  insert into public.order_events (tenant_id, order_id, from_status, to_status, actor_type, note) values
    (p_tenant, v_order.id, null, 'reserved', 'customer', 'Items and slot reserved'),
    (p_tenant, v_order.id, 'reserved', 'payment_pending', 'system', 'UPI payment instructions sent');

  return v_order;
exception
  when no_data_found then
    raise exception 'product_unavailable: a product is not available for that date';
end;
$$;

-- ===========================================================================
-- Order transitions
-- ===========================================================================
create or replace function public.transition_order(
  p_tenant     uuid,
  p_order_id   uuid,
  p_to         public.order_status,
  p_actor_type public.order_actor,
  p_actor_user uuid default null,
  p_note       text default null
) returns public.orders
language plpgsql
set search_path = ''
as $$
declare
  v_order public.orders;
  v_from  public.order_status;
begin
  select * into v_order from public.orders
   where id = p_order_id and tenant_id = p_tenant
   for update;
  v_from := v_order.status;
  if v_order.id is null then
    raise exception 'order_not_found: order % not found', p_order_id;
  end if;
  if v_order.status = p_to then
    return v_order; -- idempotent
  end if;
  if not exists (select 1 from public.order_transitions
                  where from_status = v_order.status and to_status = p_to) then
    raise exception 'invalid_transition: cannot move order from % to %', v_order.status, p_to;
  end if;
  if p_to = 'dispatched' and v_order.fulfilment_method <> 'delivery' then
    raise exception 'invalid_transition: only delivery orders are dispatched';
  end if;

  -- Stock side effects, same transaction.
  if p_to = 'cancelled' then
    perform public.release_reservations(p_tenant, v_order.hold_key, coalesce(p_note, 'cancelled'));
    perform private.release_slot_hold(p_tenant, v_order.hold_key, coalesce(p_note, 'cancelled'));
  elsif p_to = 'expired' then
    if v_order.expires_at is null or v_order.expires_at > now() then
      raise exception 'invalid_transition: order % has not expired yet', v_order.order_number;
    end if;
    perform public.expire_reservations(p_tenant, v_order.hold_key);
    perform private.expire_slot_hold(p_tenant, v_order.hold_key);
  elsif p_to = 'confirmed' then
    -- Revalidates expired holds; raises capacity_unavailable rather than confirming silently.
    perform public.confirm_reservations(p_tenant, v_order.hold_key);
    perform private.confirm_slot_hold(p_tenant, v_order.hold_key);
  end if;

  update public.orders
     set status = p_to,
         confirmed_at = case when p_to = 'confirmed' then now() else confirmed_at end,
         expires_at = case when p_to in ('confirmed', 'cancelled', 'expired') then null else expires_at end,
         cancel_reason = case when p_to = 'cancelled' then p_note else cancel_reason end
   where id = v_order.id
  returning * into v_order;

  insert into public.order_events (tenant_id, order_id, from_status, to_status, actor_type, actor_user_id, note)
  values (p_tenant, v_order.id, v_from, p_to, p_actor_type, p_actor_user, p_note);

  return v_order;
end;
$$;

-- Expire a hold (job handler): inventory + slot, and the order if it is
-- still waiting on payment. Safe to run repeatedly. Returns true if an
-- order moved to expired.
create or replace function public.expire_hold(p_tenant uuid, p_hold_key text)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_order public.orders;
begin
  select * into v_order from public.orders
   where tenant_id = p_tenant and hold_key = p_hold_key
   for update;

  perform public.expire_reservations(p_tenant, p_hold_key);
  perform private.expire_slot_hold(p_tenant, p_hold_key);

  if v_order.id is not null and v_order.status in ('reserved', 'payment_pending')
     and v_order.expires_at <= now() then
    update public.orders set status = 'expired', expires_at = null where id = v_order.id;
    insert into public.order_events (tenant_id, order_id, from_status, to_status, actor_type, note)
    values (p_tenant, v_order.id, v_order.status, 'expired', 'system', 'Payment not received before the hold expired');
    return true;
  end if;
  return false;
end;
$$;

-- Sweeper for holds whose job was lost. Returns number of orders expired.
create or replace function public.expire_due_holds(p_limit integer default 200)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_hold  record;
  v_count integer := 0;
begin
  for v_hold in
    select tenant_id, hold_key from public.inventory_reservations
     where status in ('active', 'payment_submitted') and expires_at <= now()
    union
    select tenant_id, hold_key from public.slot_reservations
     where status in ('active', 'payment_submitted') and expires_at <= now()
    limit p_limit
  loop
    if public.expire_hold(v_hold.tenant_id, v_hold.hold_key) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

create or replace function public.set_slot_capacity(p_tenant uuid, p_slot uuid, p_capacity integer)
returns public.fulfilment_slots
language plpgsql
set search_path = ''
as $$
declare
  v_slot public.fulfilment_slots;
begin
  update public.fulfilment_slots
     set capacity = p_capacity
   where id = p_slot and tenant_id = p_tenant and p_capacity >= reserved_count + committed_count
  returning * into v_slot;
  if v_slot.id is null then
    raise exception 'capacity_below_held: capacity cannot be lower than booked orders';
  end if;
  return v_slot;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.place_order(uuid, text, jsonb, jsonb, public.fulfilment_method, uuid, text, text, text)',
    'public.transition_order(uuid, uuid, public.order_status, public.order_actor, uuid, text)',
    'public.expire_hold(uuid, text)',
    'public.expire_due_holds(integer)',
    'public.set_slot_capacity(uuid, uuid, integer)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- ===========================================================================
-- Row Level Security
-- ===========================================================================
alter table public.categories        enable row level security;
alter table public.fulfilment_slots  enable row level security;
alter table public.slot_reservations enable row level security;
alter table public.customers         enable row level security;
alter table public.tenant_counters   enable row level security;
alter table public.orders            enable row level security;
alter table public.order_items       enable row level security;
alter table public.order_events      enable row level security;
alter table public.order_transitions enable row level security;

create policy categories_select on public.categories for select to authenticated
  using ((select private.is_tenant_member(tenant_id)));
create policy categories_insert on public.categories for insert to authenticated
  with check ((select private.has_tenant_permission(tenant_id, 'menu.manage')));
create policy categories_update on public.categories for update to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'menu.manage')))
  with check ((select private.has_tenant_permission(tenant_id, 'menu.manage')));
create policy categories_delete on public.categories for delete to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'menu.manage')));

create policy fulfilment_slots_select on public.fulfilment_slots for select to authenticated
  using ((select private.is_tenant_member(tenant_id)));
create policy fulfilment_slots_insert on public.fulfilment_slots for insert to authenticated
  with check ((select private.has_tenant_permission(tenant_id, 'inventory.manage'))
              and reserved_count = 0 and committed_count = 0);
create policy fulfilment_slots_update on public.fulfilment_slots for update to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'inventory.manage')))
  with check ((select private.has_tenant_permission(tenant_id, 'inventory.manage')));

create policy slot_reservations_select on public.slot_reservations for select to authenticated
  using ((select private.is_tenant_member(tenant_id)));

-- Customer records are personal data: owners only (customers.view).
create policy customers_select on public.customers for select to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'customers.view')));
create policy customers_update on public.customers for update to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'customers.view')))
  with check ((select private.has_tenant_permission(tenant_id, 'customers.view')));

-- Orders: anyone with orders.view (owners and kitchen staff).
create policy orders_select on public.orders for select to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'orders.view')));
create policy order_items_select on public.order_items for select to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'orders.view')));
create policy order_events_select on public.order_events for select to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'orders.view')));
create policy order_transitions_select on public.order_transitions for select to authenticated
  using (true);

revoke all on public.categories, public.fulfilment_slots, public.slot_reservations,
  public.customers, public.tenant_counters, public.orders, public.order_items,
  public.order_events, public.order_transitions from anon;
revoke insert, update, delete on public.categories, public.fulfilment_slots,
  public.slot_reservations, public.customers, public.tenant_counters, public.orders,
  public.order_items, public.order_events, public.order_transitions from authenticated;
revoke select on public.tenant_counters from authenticated;

grant select on public.categories, public.fulfilment_slots, public.slot_reservations,
  public.customers, public.orders, public.order_items, public.order_events,
  public.order_transitions to authenticated;
grant insert (tenant_id, name, sort_order), update (name, sort_order), delete
  on public.categories to authenticated;
grant insert (tenant_id, method, slot_date, starts_at, ends_at, capacity, cutoff_at, status)
  on public.fulfilment_slots to authenticated;
grant update (cutoff_at, status, updated_at) on public.fulfilment_slots to authenticated;
grant update (name, notes, updated_at) on public.customers to authenticated;

-- Products gained columns: extend the column grants from migration 2.
grant insert (category_id, image_url, prep_instructions, sort_order) on public.products to authenticated;
grant update (category_id, image_url, prep_instructions, sort_order) on public.products to authenticated;
