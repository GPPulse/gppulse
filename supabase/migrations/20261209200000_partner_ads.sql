-- Advertising. The letter calls PE firms "sponsors", so paying advertisers are "partners" here.
--
--   ad_bookings   one advertiser's unit, for a run of dates, in one placement
--   ad_inquiries  what comes in through /advertise
--   ad_clicks     one row per click on a partner link (through /go/<booking id>)
--
-- Partners never see subscriber data. Reports are counts only.

create table if not exists public.ad_bookings (
  id uuid primary key default gen_random_uuid(),
  advertiser text not null,
  -- presenting: under the Lede, one a day.  mid: after the Deal Tracker.  classified: one line near the foot.
  placement text not null default 'presenting' check (placement in ('presenting', 'mid', 'classified')),
  headline text,
  body text not null,
  cta_text text,
  cta_url text not null check (cta_url ~* '^https://'),
  logo_url text check (logo_url is null or logo_url ~* '^https://'),
  starts_on date not null,
  ends_on date not null,
  status text not null default 'draft' check (status in ('draft', 'live', 'paused', 'done')),
  price_usd numeric,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index if not exists ad_bookings_run_idx on public.ad_bookings (status, starts_on, ends_on);

create table if not exists public.ad_inquiries (
  id uuid primary key default gen_random_uuid(),
  name text,
  email text not null,
  company text not null,
  website text,
  interest text,
  budget text,
  message text,
  status text not null default 'new' check (status in ('new', 'replied', 'booked', 'passed')),
  created_at timestamptz not null default now()
);

create table if not exists public.ad_clicks (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.ad_bookings (id) on delete cascade,
  newsletter_id uuid references public.newsletters (id) on delete set null,
  source text not null default 'email' check (source in ('email', 'web')),
  clicked_at timestamptz not null default now()
);
create index if not exists ad_clicks_booking_idx on public.ad_clicks (booking_id, clicked_at);

alter table public.ad_bookings enable row level security;
alter table public.ad_inquiries enable row level security;
alter table public.ad_clicks enable row level security;

drop policy if exists "Staff manage ad bookings" on public.ad_bookings;
create policy "Staff manage ad bookings" on public.ad_bookings for all to authenticated
  using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "Staff manage ad inquiries" on public.ad_inquiries;
create policy "Staff manage ad inquiries" on public.ad_inquiries for all to authenticated
  using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
drop policy if exists "Staff read ad clicks" on public.ad_clicks;
create policy "Staff read ad clicks" on public.ad_clicks for select to authenticated
  using (public.is_staff(auth.uid()));

-- Where a partner link goes, and the click on the way. Called by /go/<id> with the anon key.
-- Returns null for a booking that is not live or has finished, so an old link cannot be reused.
create or replace function public.ad_click(p_booking uuid, p_newsletter uuid default null, p_source text default 'email')
returns text language plpgsql security definer set search_path = public as $$
declare v_url text;
begin
  select cta_url into v_url from public.ad_bookings
   where id = p_booking and status in ('live', 'done') and ends_on >= current_date - 60;
  if v_url is null then return null; end if;
  insert into public.ad_clicks (booking_id, newsletter_id, source)
  values (p_booking,
          (select id from public.newsletters where id = p_newsletter),
          case when p_source = 'web' then 'web' else 'email' end);
  return v_url;
end $$;
revoke all on function public.ad_click(uuid, uuid, text) from public;
grant execute on function public.ad_click(uuid, uuid, text) to anon, authenticated, service_role;

-- What a partner is sent after a run: issues it ran in, delivered, unique opens, clicks.
create or replace function public.ad_report(p_booking uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.ad_bookings; r jsonb;
begin
  if not public.is_staff(auth.uid()) and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not allowed';
  end if;
  select * into b from public.ad_bookings where id = p_booking;
  if b.id is null then return null; end if;
  with issues as (
    select n.id, n.issue_number, n.subject, n.sent_at, coalesce(n.recipient_count, 0) as delivered, coalesce(n.open_count, 0) as opens
      from public.newsletters n
     where n.status = 'sent'
       and exists (select 1 from jsonb_array_elements(coalesce(n.content -> 'partners', '[]'::jsonb)) p where p ->> 'id' = b.id::text)
  ), clicks as (
    select newsletter_id, count(*) as n from public.ad_clicks where booking_id = b.id group by 1
  )
  select jsonb_build_object(
    'advertiser', b.advertiser, 'placement', b.placement, 'starts_on', b.starts_on, 'ends_on', b.ends_on,
    'issues', coalesce((select jsonb_agg(jsonb_build_object('issue_number', i.issue_number, 'subject', i.subject, 'sent_at', i.sent_at,
                 'delivered', i.delivered, 'opens', i.opens, 'clicks', coalesce(c.n, 0)) order by i.sent_at)
                 from issues i left join clicks c on c.newsletter_id = i.id), '[]'::jsonb),
    'delivered', coalesce((select sum(delivered) from issues), 0),
    'opens', coalesce((select sum(opens) from issues), 0),
    'clicks', coalesce((select count(*) from public.ad_clicks where booking_id = b.id), 0)
  ) into r;
  return r;
end $$;
revoke all on function public.ad_report(uuid) from public;
grant execute on function public.ad_report(uuid) to authenticated, service_role;

-- Audience numbers for /advertise. Nothing is published until the list is large enough to mean
-- something (and to not embarrass anyone): below the floor every figure is null.
create or replace function public.audience_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_active int; v_floor int := 500; r jsonb;
begin
  select count(*) into v_active from public.subscribers where status = 'active';
  if v_active < v_floor then return jsonb_build_object('published', false); end if;
  select jsonb_build_object(
    'published', true,
    'subscribers', (v_active / 50) * 50,
    'firm_share', round(100.0 * (select count(*) from public.subscribers where status = 'active' and firm_type = 'firm') / v_active),
    'open_rate', (select round(100.0 * sum(open_count) / nullif(sum(recipient_count), 0))
                    from (select open_count, recipient_count from public.newsletters
                           where status = 'sent' and recipient_count > 0 order by sent_at desc limit 20) t),
    'roles', (select coalesce(jsonb_object_agg(role, n), '{}'::jsonb)
                from (select role, round(100.0 * count(*) / v_active) as n from public.subscribers
                       where status = 'active' and role is not null group by role having count(*) >= 10) t)
  ) into r;
  return r;
end $$;
revoke all on function public.audience_stats() from public;
grant execute on function public.audience_stats() to anon, authenticated, service_role;
