-- Scheduling that does not depend on GitHub.
--
-- pg_cron inside Supabase is the backstop for both halves of the day:
--   scheduled-send   (Dec 2): sends the morning issue if GitHub's send did not.
--   scheduled-build  (Dec 8): builds the draft if GitHub's build did not.
-- Both functions are called with an x-cron-token header checked against a Vault secret.
-- The Dec 2 objects were created by hand in the project; they are recorded here so the repo
-- matches production. Everything below is safe to run again.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- The shared token. Random, created once, never displayed.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'scheduled_send_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'scheduled_send_token', 'x-cron-token for scheduled-send and scheduled-build');
  end if;
end $$;

create or replace function public.verify_scheduled_send_token(p_token text)
returns boolean language sql security definer set search_path to '' as $$
  select length(coalesce(p_token,'')) >= 32 and exists (
    select 1 from vault.decrypted_secrets where name = 'scheduled_send_token' and decrypted_secret = p_token);
$$;
revoke all on function public.verify_scheduled_send_token(text) from public, anon, authenticated;
grant execute on function public.verify_scheduled_send_token(text) to service_role;

create or replace function public.trigger_scheduled_send(p_dry_run boolean default false)
returns bigint language sql security definer set search_path to '' as $$
  select net.http_post(
    url := 'https://bhkiiaturzpxvoxmjlcx.supabase.co/functions/v1/scheduled-send',
    body := jsonb_build_object('dry_run', p_dry_run),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-token', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduled_send_token')),
    timeout_milliseconds := 150000);
$$;
revoke all on function public.trigger_scheduled_send(boolean) from public, anon, authenticated;

create or replace function public.trigger_scheduled_build(p_dry_run boolean default false, p_force_window boolean default false)
returns bigint language sql security definer set search_path to '' as $$
  select net.http_post(
    url := 'https://bhkiiaturzpxvoxmjlcx.supabase.co/functions/v1/scheduled-build',
    body := jsonb_build_object('dry_run', p_dry_run, 'force_window', p_force_window),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-token', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduled_send_token')),
    timeout_milliseconds := 150000);
$$;
revoke all on function public.trigger_scheduled_build(boolean, boolean) from public, anon, authenticated;

-- One row per backstop build: which pipeline_runs row it writes to, and a short lock so two
-- ticks never run the same step at once. Progress itself is read from pipeline_runs.steps.
create table if not exists public.pipeline_backstop (
  day date not null,                       -- Central date the tick ran on
  win text not null check (win in ('evening', 'morning')),
  run_id uuid not null,
  busy_until timestamptz,
  attempts jsonb not null default '{}'::jsonb,  -- times each step was asked for
  classify_done boolean not null default false,
  finished boolean not null default false,
  note text,
  created_at timestamptz not null default now(),
  primary key (day, win)
);
alter table public.pipeline_backstop enable row level security;
-- No policies: only the service role (edge functions) reads or writes it.

-- Send fallbacks: weekdays 11:55, 12:25, 13:00 UTC. Each is a no-op once the issue is out.
select cron.schedule('gp-pulse-send-fallback-1', '55 11 * * 1-5', 'SELECT public.trigger_scheduled_send()');
select cron.schedule('gp-pulse-send-fallback-2', '25 12 * * 1-5', 'SELECT public.trigger_scheduled_send()');
select cron.schedule('gp-pulse-send-fallback-3', '0 13 * * 1-5', 'SELECT public.trigger_scheduled_send()');

-- Build backstop: every three minutes across the hours that can fall inside the evening window
-- (from 6pm Central) or the morning window (before 7am Central) in either winter or summer time.
-- The function itself decides, in Central time, whether a tick is inside a window.
select cron.schedule('gp-pulse-build-backstop', '*/3 0-5,8-12,23 * * *', 'SELECT public.trigger_scheduled_build()');

-- The ticks add about 200 rows a day to pg_cron's history; keep a week.
select cron.schedule('gp-pulse-cron-history-trim', '17 7 * * *', $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);
