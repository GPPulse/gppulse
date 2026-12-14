-- Conditional requests for feeds: the ETag and Last-Modified a feed answered with, so the next
-- read can ask "anything new since?" and get a 304 instead of the whole document.
-- scrape-rss works without these columns (it then always asks for the full feed).
alter table public.rss_feeds
  add column if not exists etag text,
  add column if not exists last_modified text;
