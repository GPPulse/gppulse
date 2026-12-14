-- The writers' desk (edit-desk function): what the desk worked from and what it changed.
--
-- Kept out of newsletters.content on purpose. That column is what the public issue page reads,
-- and the reporting packet holds source pages and the links research came from; readers are
-- never shown where a deal was found. Service role only, plus read access for staff.
-- Safe to run again.

create table if not exists public.issue_desk (
  newsletter_id uuid primary key references public.newsletters(id) on delete cascade,
  -- Subject, preheader, Lede and takes as the first writing pass left them, for before/after.
  before jsonb,
  -- One reporting packet per deal chosen for reporting: source page text, cited outside facts, sponsor history.
  packets jsonb not null default '[]'::jsonb,
  -- What each stage did: cuts, rewrites, refusals, and why.
  notes jsonb not null default '[]'::jsonb,
  -- Every subject line considered, with its score and the reasons.
  headline jsonb,
  -- Which stages have run, and when. A stage that has run is not run twice for one issue.
  stages jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.issue_desk enable row level security;
drop policy if exists "Staff can read the desk" on public.issue_desk;
create policy "Staff can read the desk" on public.issue_desk for select to authenticated using (public.is_staff(auth.uid()));

-- Open rate by kind of subject line (deal, scoop, pattern, count, people, fund), sent issues only.
-- subject_type is written into the issue's content by the headline desk; older issues have none.
create or replace view public.headline_performance with (security_invoker = true) as
select coalesce(content->>'subject_type', 'not typed') as subject_type,
       count(*) as issues,
       sum(coalesce(recipient_count, 0)) as recipients,
       round(100.0 * sum(coalesce(open_count, 0)) / nullif(sum(coalesce(recipient_count, 0)), 0), 1) as open_rate_pct,
       round(100.0 * sum(coalesce(click_count, 0)) / nullif(sum(coalesce(recipient_count, 0)), 0), 1) as click_rate_pct,
       max(sent_at) as last_sent
from public.newsletters
where status = 'sent' and sent_at is not null
group by 1;
revoke all on public.headline_performance from anon, authenticated;
