-- Security hardening, Dec 24, 2026.
-- 1. A counter for abuse limits on the public signup, tip and inquiry actions.
-- 2. The public (anon) key may only read. Row-level security already blocked its writes; this removes
--    the table-level permission as well, so a future policy mistake cannot open a write.
-- 3. Helper functions get a fixed search_path.

create table if not exists public.rate_limits (
  bucket text not null,
  key text not null,
  window_start timestamptz not null,
  hits integer not null default 1,
  primary key (bucket, key, window_start)
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

-- Counts one hit and answers whether the caller is still within p_max for the current window.
-- The key is a daily hash of the caller's address made by the edge function; no IP is stored.
create or replace function public.rate_hit(p_bucket text, p_key text, p_window_seconds integer, p_max integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / greatest(p_window_seconds, 1)) * greatest(p_window_seconds, 1));
  v_hits integer;
begin
  insert into public.rate_limits as r (bucket, key, window_start, hits)
  values (left(p_bucket, 40), left(p_key, 64), v_start, 1)
  on conflict (bucket, key, window_start) do update set hits = r.hits + 1
  returning hits into v_hits;
  -- Housekeeping, about one call in fifty.
  if random() < 0.02 then
    delete from public.rate_limits where window_start < now() - interval '2 days';
  end if;
  return v_hits <= p_max;
end $$;
revoke all on function public.rate_hit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.rate_hit(text, text, integer, integer) to service_role;

-- The public key reads; it never writes.
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon;
alter default privileges in schema public revoke insert, update, delete, truncate, references, trigger on tables from anon;

-- Fixed search_path on helpers the linter flagged.
alter function public.co_key(text) set search_path = '';
alter function public.sponsor_key(text) set search_path = '';
alter function public.article_publisher(text) set search_path = '';

-- Functions the site never calls with the public key.
revoke execute on function public.ad_report(uuid) from public, anon;
grant execute on function public.ad_report(uuid) to authenticated, service_role;
