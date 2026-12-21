-- First-party website analytics for Eric Azibataram Consultancy
-- Run once in Supabase SQL Editor. This is separate from public.site_data.
create extension if not exists pgcrypto;

create table if not exists public.website_analytics (
  event_id uuid primary key,
  visitor_id uuid not null,
  visited_at timestamptz not null default now(),
  page text not null check (char_length(page) <= 160),
  traffic_source text not null check (traffic_source in ('google','facebook','linkedin','direct','referral')),
  referrer_host text,
  device_type text not null check (device_type in ('android','iphone','tablet','desktop','other')),
  country text,
  city text,
  constraint website_analytics_page_not_admin check (page not like '/admin%')
);

create index if not exists website_analytics_visited_at_idx on public.website_analytics (visited_at desc);
create index if not exists website_analytics_visitor_date_idx on public.website_analytics (visitor_id, visited_at desc);
create index if not exists website_analytics_source_date_idx on public.website_analytics (traffic_source, visited_at desc);
create index if not exists website_analytics_page_date_idx on public.website_analytics (page, visited_at desc);

alter table public.website_analytics enable row level security;

-- No browser/public Supabase role can read, insert, update or delete analytics.
drop policy if exists "No public analytics access" on public.website_analytics;
create policy "No public analytics access"
  on public.website_analytics for all
  to anon, authenticated
  using (false)
  with check (false);

revoke all on public.website_analytics from anon, authenticated;
grant all on public.website_analytics to service_role;

comment on table public.website_analytics is
  'First-party page-view events. No IP address, name, email, phone number or other direct identifier is stored.';
