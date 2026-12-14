-- Filings matcher: what each Form D says about who is behind it, and which watchlist sponsor
-- (if any) it was matched to. All columns are nullable and additive.
--   related_persons   names on the filing; NULL means "stored before the matcher, not yet re-read"
--   signal_kind       fund | deal_vehicle | portfolio_company | other
--   deal_name         for a deal vehicle, what its name says the deal is
ALTER TABLE public.sec_form_d
  ADD COLUMN IF NOT EXISTS related_persons jsonb,
  ADD COLUMN IF NOT EXISTS first_sale date,
  ADD COLUMN IF NOT EXISTS matched_firm_id uuid REFERENCES public.pe_firm_sources(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS matched_firm text,
  ADD COLUMN IF NOT EXISTS match_basis text,
  ADD COLUMN IF NOT EXISTS match_confidence text,
  ADD COLUMN IF NOT EXISTS signal_kind text,
  ADD COLUMN IF NOT EXISTS deal_name text,
  ADD COLUMN IF NOT EXISTS matched_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_sec_form_d_matched ON public.sec_form_d (matched_firm_id, filed_at DESC) WHERE matched_firm_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sec_form_d_unread ON public.sec_form_d (filed_at DESC) WHERE related_persons IS NULL;
