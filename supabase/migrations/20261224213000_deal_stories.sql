-- Deal stories: the full write-up of a deal, shown on the deal's own page of the site
-- (/deals/<sponsor>-<target>-<id>). Written by the edit-desk function's "stories" stage from the
-- same reporting packet the Lede and takes are written from. The issue itself keeps only the
-- address, the headline and a short version, which the email prints with a link.
--
-- One story per deal. A story is readable by the public only once the issue it was written for
-- has been sent: before that it is a draft like the issue is. The packets and source links a
-- story was written from stay in issue_desk (staff only).
-- Safe to run again.

create table if not exists public.deal_stories (
  deal_id uuid primary key references public.deals(id) on delete cascade,
  -- The issue the story was written for. A deal that runs again keeps its first story.
  newsletter_id uuid references public.newsletters(id) on delete set null,
  headline text not null,
  -- One sentence under the headline.
  dek text,
  -- The story: a JSON array of paragraphs.
  body jsonb not null default '[]'::jsonb,
  -- The email's version: two or three sentences.
  brief text,
  words integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists deal_stories_newsletter_idx on public.deal_stories (newsletter_id);

alter table public.deal_stories enable row level security;
drop policy if exists "Public can read stories from sent issues" on public.deal_stories;
create policy "Public can read stories from sent issues" on public.deal_stories for select
  using (exists (select 1 from public.newsletters n where n.id = deal_stories.newsletter_id and n.status = 'sent'));
drop policy if exists "Staff can read every story" on public.deal_stories;
create policy "Staff can read every story" on public.deal_stories for select to authenticated using (public.is_staff(auth.uid()));
drop policy if exists "Staff can edit stories" on public.deal_stories;
create policy "Staff can edit stories" on public.deal_stories for all to authenticated using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
