// Shared content types for The GP Pulse newsletter (schema v2).
// Keep this file in sync with src/lib/newsletter-content.ts on the front end.

export interface MarketQuote {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
  unit?: "index" | "percent" | "bps" | "usd";
}

export interface Article {
  id: string;
  title: string;
  summary: string | null;
  category: string | null;
  source: string;
  source_url: string | null;
  fund_size_relevant?: boolean | null;
  why_it_matters?: string;
}

export interface DealRow {
  id?: string;
  sponsor: string;
  target: string;
  deal_type: "platform" | "add-on" | "exit" | "recap" | "growth" | "carve-out" | "secondary" | "other";
  sector: string | null;
  enterprise_value_millions: number | null;
  ebitda_millions: number | null;
  ev_ebitda_multiple: number | null;
  figures_disclosed: boolean;
  summary: string | null;
  source: string;
  source_url: string | null;
  editor_take?: string | null;
  featured?: boolean;
  // v2.1: what the release leaves out
  platform?: string | null;
  advisors?: string | null;
  lender?: string | null;
  seller_type?: string | null;
  hq_state?: string | null;
  found_via?: string | null;
  below_radar?: boolean;
  file?: string[];
  /** Set when the deal was in our tracker before today's report: the day we first had it (YYYY-MM-DD). */
  first_seen?: string;
  /** Set by the edit desk. "brief" runs as one line: no chips, no take, no file. Unset on older issues, which render in full. */
  tier?: "full" | "brief";
  /** Set by the desk when the deal has a full write-up on the site: its address, headline and the short version the email prints. */
  story?: StoryRef | null;
}

/** A deal's full write-up on the site (see _shared/stories.ts). `id` is the tracker row the story hangs on. */
export interface StoryRef { id: string; path: string; headline: string; brief: string }

/** A deal or signal nobody announced: banker tombstone, trade/local press, portfolio page, filing. */
export interface RadarItem {
  headline: string;
  body: string | null;
  found_via: string;      // display label, e.g. "Banker tombstone"
  source: string;
  source_url: string | null;
  confirmed: boolean;     // false = a signal (e.g. new name on a portfolio page), worded as such
  file?: string[];
  /** The tracker deal this item was built from, so the desk can find its row. Unset on signals and filings. */
  deal?: { sponsor: string; target: string };
  story?: StoryRef | null;
  /** Set by the desk when the Lede is this item's story, so the list below does not run it twice. */
  lead?: boolean;
}

export interface Scoreboard {
  window_days: number;
  banks: { name: string; n: number; latest: string }[];
  platforms: { platform: string; sponsor: string; n: number; latest: string[] }[];
  sponsors: { sponsor: string; n: number }[];
  sectors: { sector: string; this_week: number; weekly_avg: number }[];
  radar: { below: number; total: number } | null;
}

export interface FundRow {
  id?: string;
  firm: string;
  fund_name: string;
  status: "launched" | "first_close" | "final_close" | "oversubscribed" | "other";
  strategy: string | null;
  target_millions: number | null;
  raised_millions: number | null;
  fund_number: number | null;
  headquarters: string | null;
  summary: string | null;
  source: string;
  source_url: string | null;
}

export interface EditorItem {
  id: string;
  kind: "on_the_market" | "overheard" | "reader_question" | "job" | "the_read" | "event";
  headline: string;
  body: string | null;
  url: string | null;
  attribution: string | null;
}

export interface Stat {
  value: string;
  label: string;
  context?: string;
}

export interface EditorsNote {
  headline: string;
  paragraphs: string[];
  byline?: string;
}

export interface TheRead {
  title: string;
  source: string;
  url: string | null;
  take: string;
}

/** One pick in the Saturday Weekend Reading edition: the piece, where it ran, and our note on it. */
export interface WeekendRead {
  title: string;
  publisher: string;
  url: string;
  note: string;
  minutes?: number | null;
}

export interface NewsletterContentV2 {
  version: 2;
  edition: "daily" | "weekly" | "special";
  editors_note: EditorsNote | null;
  market_data: MarketQuote[];
  by_the_numbers: Stat[];
  below_radar?: RadarItem[];
  scoreboard?: Scoreboard | null;
  top_headlines: Article[];
  deal_tracker: DealRow[];
  fund_tracker: FundRow[];
  people_moves: Article[];
  on_the_market: EditorItem[];
  overheard: EditorItem[];
  market_pulse: Article[];
  the_read: TheRead | null;
  /** Saturday edition only. */
  weekend_reads?: WeekendRead[];
  jobs: EditorItem[];
  closing_line: string | null;
  /** This week's one-click reader question (Tuesdays). */
  poll?: { id: string; question: string; options: string[] } | null;
  /** Last week's answers, once enough readers voted. `counts` lines up with `options`. */
  poll_result?: { question: string; options: string[]; counts: number[]; total: number } | null;
  /** Which kind of subject line ran (deal, scoop, pattern, count, people, fund), so open rates can be compared by kind. */
  subject_type?: string | null;
  /** What the generator's own check found wrong. Non-empty means the issue is held for the editor. */
  quality_flags?: string[];
  /** Paid placements that ran with this issue. Set at send time from ad_bookings, never by the generator. */
  partners?: PartnerUnit[];
}

/** One paid, labelled placement. See supabase/functions/_shared/partners.ts. */
export interface PartnerUnit {
  id: string;
  advertiser: string;
  placement: "presenting" | "mid" | "classified";
  headline: string | null;
  body: string;
  cta_text: string | null;
  cta_url: string;
  logo_url: string | null;
}

export function emptyContent(edition: NewsletterContentV2["edition"] = "daily"): NewsletterContentV2 {
  return {
    version: 2,
    edition,
    editors_note: null,
    market_data: [],
    by_the_numbers: [],
    below_radar: [],
    scoreboard: null,
    top_headlines: [],
    deal_tracker: [],
    fund_tracker: [],
    people_moves: [],
    on_the_market: [],
    overheard: [],
    market_pulse: [],
    the_read: null,
    jobs: [],
    closing_line: null,
  };
}

/** Upgrade a v1 content blob (sections only) into the v2 shape so old issues still render. */
export function normalizeContent(raw: unknown): NewsletterContentV2 {
  const c = (raw && typeof raw === "object" ? raw : {}) as Partial<NewsletterContentV2> & Record<string, unknown>;
  if (c.version === 2) {
    return { ...emptyContent(c.edition ?? "daily"), ...c } as NewsletterContentV2;
  }
  return {
    ...emptyContent("daily"),
    market_data: (c.market_data as MarketQuote[]) ?? [],
    top_headlines: (c.top_headlines as Article[]) ?? [],
    fund_tracker: [],
    people_moves: (c.people_moves as Article[]) ?? [],
    market_pulse: (c.market_pulse as Article[]) ?? [],
    // v1 fund_tracker was a list of articles — map them into FundRows with unknown figures
    ...(Array.isArray(c.fund_tracker)
      ? {
          fund_tracker: (c.fund_tracker as unknown as Article[]).map((a) => ({
            firm: a.source,
            fund_name: a.title,
            status: "other" as const,
            strategy: null,
            target_millions: null,
            raised_millions: null,
            fund_number: null,
            headquarters: null,
            summary: a.summary,
            source: a.source,
            source_url: a.source_url,
          })),
        }
      : {}),
  };
}

/**
 * A brief is the deal's one-sentence summary with the name it opens on set in bold.
 * Returns [name, rest]; name is "" when the sentence does not open on a party to the deal.
 */
export function briefParts(d: Pick<DealRow, "sponsor" | "target" | "platform" | "summary">): [string, string] {
  const s = (d.summary ?? "").replace(/[;,]?\s*(the )?(financial )?terms (of the (deal|transaction) )?(were|are) not disclosed\.?\s*$/i, ".").trim();
  if (!s) return [d.sponsor, ` / ${d.target}.`];
  const short = (n: string) => n.replace(/\s*\(.*?\)\s*/g, " ").replace(/,?\s+(capital|partners|equity|group|management|holdings|llc|inc|lp)\.?(\s+(capital|partners|equity|group|management|llc|inc|lp)\.?)*\s*$/i, "").trim();
  const names = [d.platform ?? "", d.sponsor, d.target, short(d.sponsor), short(d.platform ?? "")].filter((n) => n.length >= 3).sort((a, b) => b.length - a.length);
  const lead = names.find((n) => s.toLowerCase().startsWith(n.toLowerCase()) && !/[a-z0-9]/i.test(s[n.length] ?? " "));
  return lead ? [s.slice(0, lead.length), s.slice(lead.length)] : ["", s];
}

export const fmtMillions = (m: number | null | undefined): string => {
  if (m === null || m === undefined || Number.isNaN(m)) return "n/d";
  if (m >= 1000) return `$${(m / 1000).toFixed(m % 1000 === 0 ? 0 : 1)}B`;
  return `$${Math.round(m)}M`;
};

export const fmtMultiple = (x: number | null | undefined): string =>
  x === null || x === undefined || Number.isNaN(x) ? "n/d" : `${x.toFixed(1)}x`;

export const DEAL_TYPE_LABEL: Record<DealRow["deal_type"], string> = {
  platform: "Platform",
  "add-on": "Add-on",
  exit: "Exit",
  recap: "Recap",
  growth: "Growth",
  "carve-out": "Carve-out",
  secondary: "Secondary",
  other: "Deal",
};

export const FUND_STATUS_LABEL: Record<FundRow["status"], string> = {
  launched: "In market",
  first_close: "First close",
  final_close: "Final close",
  oversubscribed: "Oversubscribed",
  other: "Update",
};
