-- Run once in the Supabase SQL editor. API writes use the service key after Auth verification.
create extension if not exists pgcrypto;

create table if not exists public.inventory_listings (
  id text primary key,
  source_row_id text,
  site_or_app text not null default '',
  platform text not null default '',
  environment text not null default '',
  media_type text not null default '',
  reach_m numeric,
  floor_cpm_inr numeric,
  language text not null default '',
  category text,
  seller text,
  deal_id text,
  source_url text,
  last_verified text,
  source_platform text not null default '',
  confirmed_by text,
  confirmed_at timestamptz,
  audience jsonb not null default '[]'::jsonb,
  tv jsonb,
  seller_lines jsonb not null default '[]'::jsonb,
  seller_check_status text not null default 'not checked',
  seller_checked_at timestamptz,
  blocked_reason text,
  blocked_by text,
  blocked_at timestamptz,
  status text not null default 'Check first' check (status in ('Blocked','Check first','Ready')),
  reasons jsonb not null default '[]'::jsonb,
  next_step text not null default '',
  sample boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.inventory_history (
  id uuid primary key default gen_random_uuid(),
  listing_id text not null,
  old_value jsonb,
  new_value jsonb,
  who text not null,
  at timestamptz not null default now(),
  why text not null
);

create index if not exists inventory_history_listing_at on public.inventory_history (listing_id, at desc);

create table if not exists public.inventory_aliases (
  id uuid primary key default gen_random_uuid(),
  canonical_name text not null,
  alias text not null unique,
  platform text,
  created_at timestamptz not null default now()
);
create table if not exists public.inventory_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Existing brief and approval records also need durable storage in Netlify Functions.
create table if not exists public.app_records (
  id text primary key,
  kind text not null check (kind in ('proposal','approval','salesforce')),
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

drop policy if exists "authenticated users can read inventory" on public.inventory_listings;
create policy "authenticated users can read inventory" on public.inventory_listings for select to authenticated using (true);
drop policy if exists "authenticated users can read inventory history" on public.inventory_history;
create policy "authenticated users can read inventory history" on public.inventory_history for select to authenticated using (true);

create or replace function public.replace_inventory(p_rows jsonb)
returns setof public.inventory_listings
language plpgsql security definer set search_path = public as $$
begin
  delete from public.inventory_listings;
  return query
    insert into public.inventory_listings (
      id,source_row_id,site_or_app,platform,environment,media_type,reach_m,floor_cpm_inr,language,category,seller,
      deal_id,source_url,last_verified,source_platform,confirmed_by,confirmed_at,audience,tv,seller_lines,seller_check_status,seller_checked_at,blocked_reason,blocked_by,blocked_at,status,reasons,next_step,sample
    )
    select id,source_row_id,site_or_app,platform,environment,media_type,nullif(reach_m,'')::numeric,nullif(floor_cpm_inr,'')::numeric,
      language,category,seller,deal_id,source_url,nullif(last_verified,''),source_platform,confirmed_by,nullif(confirmed_at,'')::timestamptz,
      coalesce(audience,'[]'::jsonb),tv,coalesce(seller_lines,'[]'::jsonb),coalesce(seller_check_status,'not checked'),nullif(seller_checked_at,'')::timestamptz,blocked_reason,blocked_by,nullif(blocked_at,'')::timestamptz,status,
      coalesce(reasons,'[]'::jsonb),next_step,false
    from jsonb_to_recordset(p_rows) as x(
      id text,source_row_id text,site_or_app text,platform text,environment text,media_type text,reach_m text,floor_cpm_inr text,
      language text,category text,seller text,deal_id text,source_url text,last_verified text,source_platform text,
      confirmed_by text,confirmed_at text,audience jsonb,tv jsonb,seller_lines jsonb,seller_check_status text,seller_checked_at text,
      blocked_reason text,blocked_by text,blocked_at text,
      status text,reasons jsonb,next_step text,sample boolean
    ) returning *;
end $$;
revoke all on function public.replace_inventory(jsonb) from public, anon, authenticated;
grant execute on function public.replace_inventory(jsonb) to service_role;

alter table public.inventory_listings enable row level security;
alter table public.inventory_history enable row level security;
alter table public.inventory_aliases enable row level security;
alter table public.inventory_settings enable row level security;
alter table public.app_records enable row level security;
-- The application server verifies Supabase Auth tokens and uses the service role key.
-- No anonymous direct table access is granted; service role bypasses RLS server-side.

do $$ begin
  alter publication supabase_realtime add table public.inventory_listings;
exception when duplicate_object then null;
when undefined_object then raise notice 'Create the supabase_realtime publication first if it is not present';
end $$;
