-- Aggregator re-date guard.
--
-- On Dec 7 Google News re-indexed part of PE Hub's archive. iPROMOTEu (Jan 2023), TPMG (Dec 2021)
-- and Wedgewood (Jun 2022) all arrived stamped 12:29 UTC that morning, 28 seconds apart, and all
-- three were written into the Dec 8 draft as new deals. Conseev (Aug 2020) came the same way.
--
-- An aggregator's timestamp is when it indexed the story, not when the story ran. A burst of
-- stories from one publisher inside two minutes is a re-index, not a news day. Wires
-- (Business Wire, PR Newswire, GlobeNewswire) are left out: they really do publish in batches
-- on the hour.
--
-- A deal caught here is stored with date_known = false and hidden = true, so it never reaches an
-- issue or a count unless someone un-hides it.

CREATE OR REPLACE FUNCTION public.article_publisher(title text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  -- Google News titles end " - Publisher".
  SELECT nullif(lower(trim(regexp_replace(coalesce(title, ''), '^.* - ', ''))), lower(trim(coalesce(title, ''))));
$$;

CREATE OR REPLACE FUNCTION public.aggregator_redated(p_article_id uuid, p_source_url text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH a AS (
    SELECT id, source_url, title, published_at, public.article_publisher(title) AS pub
    FROM articles
    WHERE (p_article_id IS NOT NULL AND id = p_article_id) OR (p_source_url IS NOT NULL AND source_url = p_source_url)
    ORDER BY published_at NULLS LAST LIMIT 1
  )
  SELECT coalesce((
    SELECT count(*) >= 3
    FROM a, articles o
    WHERE (a.source_url ~* '(news\.google\.com|bing\.com/news)')
      AND a.pub IS NOT NULL
      AND a.pub !~* '(business ?wire|pr ?newswire|globe ?newswire|accesswire|prweb)'
      AND o.source_url ~* '(news\.google\.com|bing\.com/news)'
      AND public.article_publisher(o.title) = a.pub
      AND o.published_at BETWEEN a.published_at - interval '2 minutes' AND a.published_at + interval '2 minutes'
  ), false);
$$;
REVOKE ALL ON FUNCTION public.aggregator_redated(uuid, text) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.deals_before_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  pub timestamptz;
  url_year int;
  prior uuid;
BEGIN
  NEW.first_seen_on := coalesce(NEW.first_seen_on, current_date);
  SELECT a.published_at INTO pub FROM articles a
   WHERE (NEW.article_id IS NOT NULL AND a.id = NEW.article_id) OR (NEW.source_url IS NOT NULL AND a.source_url = NEW.source_url)
   ORDER BY a.published_at NULLS LAST LIMIT 1;
  IF pub IS NOT NULL AND public.aggregator_redated(NEW.article_id, NEW.source_url) THEN
    NEW.date_known := false;
    NEW.hidden := true;
  ELSIF pub IS NOT NULL THEN
    NEW.date_known := true;
    NEW.announced_on := least(coalesce(NEW.announced_on, current_date), (pub AT TIME ZONE 'America/New_York')::date);
  ELSE
    NEW.date_known := false;
    url_year := (substring(coalesce(NEW.source_url, '') from '/(20[0-9]{2})(?:/|-)'))::int;
    IF url_year IS NOT NULL AND url_year < extract(year from current_date)::int THEN
      NEW.announced_on := make_date(url_year, 12, 31);
      NEW.hidden := true;
    END IF;
  END IF;

  SELECT d.id INTO prior FROM deals d
   WHERE d.duplicate_of IS NULL AND d.announced_on > current_date - 90
     AND public.sponsor_key(d.sponsor) = public.sponsor_key(NEW.sponsor)
     AND public.same_company(d.target, NEW.target)
   ORDER BY d.created_at LIMIT 1;
  IF prior IS NOT NULL THEN
    NEW.duplicate_of := prior;
    NEW.hidden := true;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.deals_before_insert() FROM public, anon, authenticated;
