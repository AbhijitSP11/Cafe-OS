-- BatchFlow Phase 3: manual UPI payment verification (BRD Module H).
--
-- A customer submits a UTR (and optionally a screenshot) for an order. The
-- order moves to payment_review and its holds are extended so stock is kept
-- while the business checks its bank app. Nothing here ever approves a
-- payment automatically: only verify_payment, called for a signed-in user
-- with payments.verify, confirms an order.

create type public.payment_submission_status as enum ('submitted', 'verified', 'rejected');

create table public.payment_submissions (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references public.tenants (id) on delete cascade,
  order_id              uuid not null,
  amount_paise          integer not null check (amount_paise >= 0),
  utr                   text not null check (utr ~ '^[0-9]{12}$'),
  screenshot_path       text check (screenshot_path is null or length(screenshot_path) <= 300),
  status                public.payment_submission_status not null default 'submitted',
  -- Another order in this business that already used the same UTR, if any.
  -- A flag for the reviewer, never an automatic decision.
  duplicate_of_order_id uuid,
  submitted_at          timestamptz not null default now(),
  reviewed_at           timestamptz,
  reviewed_by           uuid references auth.users (id) on delete set null,
  review_note           text check (review_note is null or length(review_note) <= 500),
  foreign key (tenant_id, order_id) references public.orders (tenant_id, id) on delete cascade,
  foreign key (tenant_id, duplicate_of_order_id) references public.orders (tenant_id, id) on delete set null (duplicate_of_order_id),
  unique (tenant_id, id)
);
create index payment_submissions_order_idx on public.payment_submissions (tenant_id, order_id, submitted_at desc);
create index payment_submissions_utr_idx on public.payment_submissions (tenant_id, utr);
create index payment_submissions_queue_idx on public.payment_submissions (tenant_id, submitted_at)
  where status = 'submitted';
-- Backstops: one open submission per order, and a UTR can pay for one order only.
create unique index payment_submissions_one_open on public.payment_submissions (order_id)
  where status = 'submitted';
create unique index payment_submissions_utr_once on public.payment_submissions (tenant_id, utr)
  where status = 'verified';

-- ---------------------------------------------------------------------------
-- Keep the holds of an order under review. Unlike
-- mark_reservations_payment_submitted this never raises: a hold that has
-- already lapsed simply stays lapsed and is revalidated on approval.
-- ---------------------------------------------------------------------------
create or replace function private.extend_holds_for_review(p_tenant uuid, p_hold_key text, p_until timestamptz)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_inv  integer;
  v_slot integer;
begin
  update public.inventory_reservations
     set status = 'payment_submitted', expires_at = greatest(expires_at, p_until)
   where tenant_id = p_tenant and hold_key = p_hold_key
     and status in ('active', 'payment_submitted') and expires_at > now();
  get diagnostics v_inv = row_count;

  update public.slot_reservations
     set status = 'payment_submitted', expires_at = greatest(expires_at, p_until)
   where tenant_id = p_tenant and hold_key = p_hold_key
     and status in ('active', 'payment_submitted') and expires_at > now();
  get diagnostics v_slot = row_count;

  if v_inv + v_slot > 0 then
    perform public.enqueue_job(
      'reservation.expire',
      jsonb_build_object('tenant_id', p_tenant, 'hold_key', p_hold_key),
      p_until, p_tenant,
      'reservation.expire:' || p_tenant || ':' || p_hold_key
    );
  end if;
  return v_inv + v_slot;
end;
$$;
revoke all on function private.extend_holds_for_review(uuid, text, timestamptz) from public;
grant execute on function private.extend_holds_for_review(uuid, text, timestamptz) to service_role;

-- ===========================================================================
-- submit_payment: customer side (WhatsApp webhook / dev simulator).
-- Errors: order_not_found, payment_not_expected, order_expired,
--   already_submitted, invalid_utr
-- ===========================================================================
create or replace function public.submit_payment(
  p_tenant          uuid,
  p_order_id        uuid,
  p_utr             text,
  p_screenshot_path text default null,
  p_review_minutes  integer default 240
) returns public.payment_submissions
language plpgsql
set search_path = ''
as $$
declare
  v_order public.orders;
  v_sub   public.payment_submissions;
  v_utr   text := regexp_replace(coalesce(p_utr, ''), '\s', '', 'g');
  v_dup   uuid;
  v_until timestamptz;
begin
  if v_utr !~ '^[0-9]{12}$' then
    raise exception 'invalid_utr: a UPI reference (UTR) is 12 digits';
  end if;

  select * into v_order from public.orders
   where id = p_order_id and tenant_id = p_tenant
   for update;
  if v_order.id is null then
    raise exception 'order_not_found: order % not found', p_order_id;
  end if;

  -- Idempotent for a repeated message carrying the same UTR.
  select * into v_sub from public.payment_submissions
   where order_id = v_order.id and utr = v_utr and status in ('submitted', 'verified')
   order by submitted_at desc limit 1;
  if v_sub.id is not null then
    return v_sub;
  end if;

  if v_order.status = 'payment_review' then
    raise exception 'already_submitted: a payment for order % is already being checked', v_order.order_number;
  elsif v_order.status = 'payment_pending' then
    if v_order.expires_at is not null and v_order.expires_at <= now() then
      raise exception 'order_expired: order % expired before payment was submitted', v_order.order_number;
    end if;
  elsif v_order.status <> 'payment_rejected' then
    raise exception 'payment_not_expected: order % is %', v_order.order_number, v_order.status;
  end if;

  select order_id into v_dup from public.payment_submissions
   where tenant_id = p_tenant and utr = v_utr and order_id <> v_order.id
   order by submitted_at limit 1;

  insert into public.payment_submissions (tenant_id, order_id, amount_paise, utr, screenshot_path, duplicate_of_order_id)
  values (p_tenant, v_order.id, v_order.total_paise, v_utr, p_screenshot_path, v_dup)
  returning * into v_sub;

  -- Hold stock at least until the slot ends, and for the review window.
  v_until := greatest(now() + make_interval(mins => p_review_minutes), v_order.slot_ends_at);
  perform private.extend_holds_for_review(p_tenant, v_order.hold_key, v_until);

  perform public.transition_order(p_tenant, v_order.id, 'payment_review', 'customer', null,
    'UTR ' || v_utr || case when v_dup is not null then ' (UTR already used on another order)' else '' end);
  update public.orders set payment_status = 'submitted', expires_at = null where id = v_order.id;

  return v_sub;
end;
$$;

-- ===========================================================================
-- verify_payment / reject_payment: business side, after the app has checked
-- payments.verify. Approval goes through transition_order, which revalidates
-- lapsed holds and raises capacity_unavailable instead of overselling.
-- Errors: submission_not_found, submission_closed, utr_already_verified,
--   reason_required, plus anything transition_order raises.
-- ===========================================================================
create or replace function public.verify_payment(
  p_tenant     uuid,
  p_submission uuid,
  p_actor_type public.order_actor,
  p_actor_user uuid,
  p_note       text default null
) returns public.orders
language plpgsql
set search_path = ''
as $$
declare
  v_sub   public.payment_submissions;
  v_order public.orders;
begin
  select * into v_sub from public.payment_submissions
   where id = p_submission and tenant_id = p_tenant
   for update;
  if v_sub.id is null then
    raise exception 'submission_not_found: payment % not found', p_submission;
  end if;

  select * into v_order from public.orders where id = v_sub.order_id and tenant_id = p_tenant for update;

  if v_sub.status = 'verified' then
    return v_order; -- idempotent
  elsif v_sub.status <> 'submitted' then
    raise exception 'submission_closed: this payment was already %', v_sub.status;
  end if;

  if exists (select 1 from public.payment_submissions
              where tenant_id = p_tenant and utr = v_sub.utr and status = 'verified') then
    raise exception 'utr_already_verified: UTR % already paid for another order', v_sub.utr;
  end if;

  v_order := public.transition_order(p_tenant, v_sub.order_id, 'confirmed', p_actor_type, p_actor_user,
    coalesce(p_note, 'Payment verified (UTR ' || v_sub.utr || ')'));

  update public.payment_submissions
     set status = 'verified', reviewed_at = now(), reviewed_by = p_actor_user, review_note = p_note
   where id = v_sub.id;
  update public.orders set payment_status = 'verified' where id = v_order.id
  returning * into v_order;
  return v_order;
end;
$$;

create or replace function public.reject_payment(
  p_tenant     uuid,
  p_submission uuid,
  p_actor_type public.order_actor,
  p_actor_user uuid,
  p_reason     text
) returns public.orders
language plpgsql
set search_path = ''
as $$
declare
  v_sub   public.payment_submissions;
  v_order public.orders;
begin
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'reason_required: give a reason for rejecting the payment';
  end if;

  select * into v_sub from public.payment_submissions
   where id = p_submission and tenant_id = p_tenant
   for update;
  if v_sub.id is null then
    raise exception 'submission_not_found: payment % not found', p_submission;
  end if;

  select * into v_order from public.orders where id = v_sub.order_id and tenant_id = p_tenant for update;

  if v_sub.status = 'rejected' then
    return v_order; -- idempotent
  elsif v_sub.status <> 'submitted' then
    raise exception 'submission_closed: this payment was already %', v_sub.status;
  end if;

  v_order := public.transition_order(p_tenant, v_sub.order_id, 'payment_rejected', p_actor_type, p_actor_user, p_reason);

  update public.payment_submissions
     set status = 'rejected', reviewed_at = now(), reviewed_by = p_actor_user, review_note = p_reason
   where id = v_sub.id;
  update public.orders set payment_status = 'rejected' where id = v_order.id
  returning * into v_order;
  return v_order;
end;
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.submit_payment(uuid, uuid, text, text, integer)',
    'public.verify_payment(uuid, uuid, public.order_actor, uuid, text)',
    'public.reject_payment(uuid, uuid, public.order_actor, uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;

-- The dashboard may only move orders to payment_review/confirmed/rejected
-- through the functions above, so a cancelled order under review releases
-- its holds like any other (transition_order already does that).

-- ===========================================================================
-- Row Level Security: payment evidence is visible only to payments.verify.
-- ===========================================================================
alter table public.payment_submissions enable row level security;

create policy payment_submissions_select on public.payment_submissions
  for select to authenticated
  using (private.has_tenant_permission(tenant_id, 'payments.verify'));

revoke all on public.payment_submissions from anon, authenticated;
grant select on public.payment_submissions to authenticated;
grant all on public.payment_submissions to service_role;

-- ===========================================================================
-- Storage: private bucket for screenshots, path <tenant_id>/<order_id>/<file>.
-- No storage.objects policy is added, so only the service role can read or
-- write; the dashboard serves short-lived signed URLs after checking
-- payments.verify. Skipped where the storage schema doesn't exist (CI).
-- ===========================================================================
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('payment-proofs', 'payment-proofs', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;
  end if;
end;
$$;
