-- BatchFlow Phase 1 foundation: tenants, membership, roles/permissions,
-- settings, audit log, and Row Level Security.
--
-- Principles (BRD §8, §11):
--   * Every tenant-owned row carries tenant_id.
--   * Tenant access is resolved from auth.uid() in the database, never from
--     a client-supplied tenant id.
--   * RLS is enabled on every table in the public schema.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Private schema for security-definer helpers (not exposed through the API).
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.tenant_status as enum ('onboarding', 'active', 'suspended');
create type public.member_role as enum ('owner', 'staff');
create type public.member_status as enum ('invited', 'active', 'disabled');
create type public.whatsapp_status as enum ('not_connected', 'pending', 'test', 'production');

-- ---------------------------------------------------------------------------
-- Shared trigger: updated_at
-- ---------------------------------------------------------------------------
create or replace function private.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Platform administrators (Viora Tech staff)
-- ---------------------------------------------------------------------------
create table public.platform_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Tenants
-- ---------------------------------------------------------------------------
create table public.tenants (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique
              check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$'),
  name        text not null check (length(trim(name)) between 2 and 120),
  status      public.tenant_status not null default 'onboarding',
  activated_at timestamptz,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger tenants_touch before update on public.tenants
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Tenant settings (1:1 with tenant). Business profile, hours, UPI, fulfilment.
-- ---------------------------------------------------------------------------
create table public.tenant_settings (
  tenant_id        uuid primary key references public.tenants (id) on delete cascade,
  owner_name       text,
  category         text,
  description      text check (description is null or length(description) <= 2000),
  logo_url         text,
  brand_primary    text not null default '#f97316' check (brand_primary ~ '^#[0-9a-fA-F]{6}$'),
  brand_accent     text not null default '#0ea5e9' check (brand_accent ~ '^#[0-9a-fA-F]{6}$'),
  contact_phone    text,
  contact_email    text,
  address          text,
  timezone         text not null default 'Asia/Kolkata',
  -- {"mon": {"open": true, "from": "10:00", "to": "21:00"}, ...}
  operating_hours  jsonb not null default '{}'::jsonb
                   check (jsonb_typeof(operating_hours) = 'object'),
  upi_id           text check (upi_id is null or upi_id ~ '^[a-zA-Z0-9._-]{2,255}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$'),
  upi_payee_name   text,
  pickup_enabled   boolean not null default true,
  delivery_enabled boolean not null default false,
  delivery_fee_paise integer not null default 0 check (delivery_fee_paise >= 0),
  service_area     text,
  reservation_ttl_minutes integer not null default 15
                   check (reservation_ttl_minutes between 5 and 240),
  whatsapp_status  public.whatsapp_status not null default 'not_connected',
  updated_at       timestamptz not null default now()
);
create trigger tenant_settings_touch before update on public.tenant_settings
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Tenant membership
-- ---------------------------------------------------------------------------
create table public.tenant_users (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       public.member_role not null,
  status     public.member_status not null default 'active',
  display_name text,
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id)
);
create index tenant_users_user_idx on public.tenant_users (user_id);
create trigger tenant_users_touch before update on public.tenant_users
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Roles & permissions (BRD §8 entities 4-5). Static catalogue; the role enum
-- is the source of roles and role_permissions maps each to its permissions.
-- ---------------------------------------------------------------------------
create table public.permissions (
  key         text primary key,
  description text not null
);

create table public.role_permissions (
  role           public.member_role not null,
  permission_key text not null references public.permissions (key) on delete cascade,
  primary key (role, permission_key)
);

insert into public.permissions (key, description) values
  ('dashboard.view',     'View the business overview'),
  ('orders.view',        'View orders'),
  ('orders.manage',      'Cancel orders and manage fulfilment'),
  ('kitchen.operate',    'Start preparation and mark orders ready'),
  ('menu.manage',        'Create and edit products'),
  ('inventory.manage',   'Create batches and adjust capacity'),
  ('payments.verify',    'Approve or reject payments'),
  ('customers.view',     'View customer records'),
  ('reports.view',       'View reports'),
  ('settings.manage',    'Edit business, UPI and fulfilment settings'),
  ('team.manage',        'Invite and remove staff');

insert into public.role_permissions (role, permission_key)
select 'owner', key from public.permissions;

insert into public.role_permissions (role, permission_key) values
  ('staff', 'dashboard.view'),
  ('staff', 'orders.view'),
  ('staff', 'kitchen.operate');

-- ---------------------------------------------------------------------------
-- Audit log (append-only from the application's perspective)
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id           bigint generated always as identity primary key,
  tenant_id    uuid references public.tenants (id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  action       text not null,
  entity_type  text not null,
  entity_id    text,
  metadata     jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index audit_logs_tenant_created_idx on public.audit_logs (tenant_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Security helpers. SECURITY DEFINER so RLS policies can consult membership
-- without recursive policy evaluation. search_path pinned.
-- ---------------------------------------------------------------------------
create or replace function private.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.platform_admins pa where pa.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_tenant_member(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tenant_users tu
    join public.tenants t on t.id = tu.tenant_id
    where tu.tenant_id = p_tenant
      and tu.user_id = (select auth.uid())
      and tu.status = 'active'
      and t.status <> 'suspended'
  );
$$;

create or replace function private.has_tenant_permission(p_tenant uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tenant_users tu
    join public.tenants t on t.id = tu.tenant_id
    join public.role_permissions rp on rp.role = tu.role
    where tu.tenant_id = p_tenant
      and tu.user_id = (select auth.uid())
      and tu.status = 'active'
      and t.status <> 'suspended'
      and rp.permission_key = p_permission
  );
$$;

revoke all on function private.is_platform_admin() from public;
revoke all on function private.is_tenant_member(uuid) from public;
revoke all on function private.has_tenant_permission(uuid, text) from public;
grant execute on function private.is_platform_admin() to authenticated, service_role;
grant execute on function private.is_tenant_member(uuid) to authenticated, service_role;
grant execute on function private.has_tenant_permission(uuid, text) to authenticated, service_role;

-- Public RPC so the app can ask "what can I do here?" for the caller only.
create or replace function public.my_permissions(p_tenant uuid)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select rp.permission_key
  from public.tenant_users tu
  join public.tenants t on t.id = tu.tenant_id
  join public.role_permissions rp on rp.role = tu.role
  where tu.tenant_id = p_tenant
    and tu.user_id = (select auth.uid())
    and tu.status = 'active'
    and t.status <> 'suspended';
$$;
revoke all on function public.my_permissions(uuid) from public, anon;
grant execute on function public.my_permissions(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.platform_admins  enable row level security;
alter table public.tenants          enable row level security;
alter table public.tenant_settings  enable row level security;
alter table public.tenant_users     enable row level security;
alter table public.permissions      enable row level security;
alter table public.role_permissions enable row level security;
alter table public.audit_logs       enable row level security;

-- platform_admins: an admin can see the admin list; nobody writes via API.
create policy platform_admins_select on public.platform_admins
  for select to authenticated
  using ((select private.is_platform_admin()));

-- tenants: members see their tenant; platform admins see all.
-- Writes (create/activate/suspend) go through the server with service role.
create policy tenants_select on public.tenants
  for select to authenticated
  using ((select private.is_tenant_member(id)) or (select private.is_platform_admin()));

-- tenant_settings
create policy tenant_settings_select on public.tenant_settings
  for select to authenticated
  using ((select private.is_tenant_member(tenant_id)) or (select private.is_platform_admin()));

create policy tenant_settings_update on public.tenant_settings
  for update to authenticated
  using ((select private.has_tenant_permission(tenant_id, 'settings.manage')))
  with check ((select private.has_tenant_permission(tenant_id, 'settings.manage')));

-- tenant_users: members see colleagues; a user always sees their own rows.
create policy tenant_users_select on public.tenant_users
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.is_tenant_member(tenant_id))
    or (select private.is_platform_admin())
  );
-- Membership changes happen server-side (service role) after a
-- team.manage check, so invites can create auth users atomically.

-- permissions catalogue is readable by any signed-in user.
create policy permissions_select on public.permissions
  for select to authenticated using (true);
create policy role_permissions_select on public.role_permissions
  for select to authenticated using (true);

-- audit_logs: owners (reports/settings) and platform admins can read.
create policy audit_logs_select on public.audit_logs
  for select to authenticated
  using (
    (tenant_id is not null and (select private.has_tenant_permission(tenant_id, 'settings.manage')))
    or (select private.is_platform_admin())
  );

-- ---------------------------------------------------------------------------
-- Grants. anon gets nothing on tenant data. Supabase grants broad table
-- privileges by default; tighten to what policies allow.
-- ---------------------------------------------------------------------------
revoke all on public.platform_admins, public.tenants, public.tenant_settings,
  public.tenant_users, public.permissions, public.role_permissions,
  public.audit_logs from anon;

revoke insert, update, delete on public.platform_admins, public.tenants,
  public.tenant_users, public.permissions, public.role_permissions,
  public.audit_logs from authenticated;
revoke insert, update, delete on public.tenant_settings from authenticated;

grant select on public.platform_admins, public.tenants, public.tenant_settings,
  public.tenant_users, public.permissions, public.role_permissions,
  public.audit_logs to authenticated;
-- Column-level grant: tenant users may edit their profile/UPI/fulfilment
-- settings but never tenant_id or whatsapp_status. whatsapp_status is set by
-- the platform after integration verification, so an incomplete integration
-- can't be presented as production-ready (BRD Module A).
grant update (
  owner_name, category, description, logo_url, brand_primary, brand_accent,
  contact_phone, contact_email, address, timezone, operating_hours,
  upi_id, upi_payee_name, pickup_enabled, delivery_enabled,
  delivery_fee_paise, service_area, reservation_ttl_minutes, updated_at
) on public.tenant_settings to authenticated;
