-- Two additions for add-ons, which the platform company announces and its sponsor usually does not.
--
-- 1. platform_owners: the desk's own record of who owns a platform company, for the cases the
--    tracker and the portfolio pages do not cover (supabase/functions/_shared/platforms.ts reads
--    it after the tracker and before portfolio pages). One row per company. Set active = false to
--    say a company has been sold, so a portfolio page that still lists it is not believed.
--    The code runs without this table.
CREATE TABLE IF NOT EXISTS public.platform_owners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL,
  sponsor text NOT NULL,
  as_of date,
  source_url text,
  note text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS platform_owners_platform_key ON public.platform_owners (lower(platform));
ALTER TABLE public.platform_owners ENABLE ROW LEVEL SECURITY;
-- No policies: read and written with the service role only, like the other pipeline tables.

-- 2. A fourth kind of source besides sponsors, advisors, lenders and trade press: platform
--    companies whose own news page firm watch reads (firm-watch/data/platforms.json). Their
--    owner is kept in pe_firm_sources.focus. They are never on the watchlist.
ALTER TABLE public.pe_firm_sources DROP CONSTRAINT IF EXISTS pe_firm_sources_source_kind_check;
ALTER TABLE public.pe_firm_sources ADD CONSTRAINT pe_firm_sources_source_kind_check
  CHECK (source_kind IN ('sponsor', 'advisor', 'lender', 'trade', 'platform'));
