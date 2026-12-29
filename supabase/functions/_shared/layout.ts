// How an issue is laid out, worked out once and shared by the email (email.ts) and the web
// issue page (src/components/issue/IssueView.tsx). Nothing here touches the network or the
// DOM: it takes the stored issue and returns the rundown, the deal ledger, the people table
// and the fund ledger as plain data. Every line is built from fields already in the issue;
// when a field is missing the line is shorter, never padded.

import { Article, DEAL_TYPE_LABEL, DealRow, FUND_STATUS_LABEL, FundRow, MarketQuote, NewsletterContentV2, RadarItem, StoryRef } from "./content.ts";

const clean = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const endStop = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

/** $26.6M stays $26.6M (the shared formatter rounds it to $27M); $1,250M reads $1.3B. */
export function money(m: number | null | undefined): string {
  if (m === null || m === undefined || Number.isNaN(Number(m))) return "";
  const n = Number(m);
  if (n >= 1000) return `$${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}B`;
  return `$${n < 100 && !Number.isInteger(n) ? n.toFixed(1) : Math.round(n)}M`;
}

/** Where a recommended read ran, without our feed's own label: "GlobeNewswire — keyword private equity (27)" reads "GlobeNewswire". */
export const publisher = (source: string | null | undefined): string => clean(clean(source).split(/\s+[\u2014\u2013|]\s+/)[0].replace(/\s*\(\d+\)$/, ""));

// ---- index strip ---------------------------------------------------------------

export interface QuoteCell { name: string; price: string; delta: string; up: boolean; flat: boolean }

export function quoteCells(quotes: MarketQuote[] | null | undefined): QuoteCell[] {
  return (quotes ?? []).slice(0, 6).filter((q) => q && typeof q.price === "number").map((q) => {
    const rate = q.unit === "percent" || q.unit === "bps";
    const change = Number(q.change) || 0;
    const pct = Number(q.changePercent) || 0;
    const bps = Math.round(change * 100);
    const price = rate ? `${q.price.toFixed(2)}%` : q.price.toLocaleString("en-US", { maximumFractionDigits: q.price >= 1000 ? 0 : 2 });
    const sign = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "");
    const delta = rate ? `${sign(bps)}${Math.abs(bps)} bps` : `${sign(pct)}${Math.abs(pct).toFixed(2)}%`;
    return { name: q.name, price, delta, up: rate ? bps >= 0 : pct >= 0, flat: rate ? bps === 0 : pct === 0 };
  });
}

// ---- deals ---------------------------------------------------------------------

/** Names a summary may use for the target: as stored, without a parenthetical, without "Inc." */
function targetNames(target: string): string[] {
  const a = clean(target);
  const b = clean(a.replace(/\s*\(.*?\)/g, ""));
  const c = clean(b.replace(/,?\s+(inc|llc|l\.?p|ltd|corp|co)\.?$/i, ""));
  return [...new Set([a, b, c])].filter((n) => n.length >= 3).sort((x, y) => y.length - x.length);
}

const MAX_DESC_WORDS = 9;
const TAIL = /\s+(and|or|of|for|the|a|an|in|with|to|its|that|which|&)$/i;

/** Cut a clause lifted from a summary down to a short description of a business. */
function trimDesc(raw: string): string | null {
  let s = clean(raw).replace(/^(?:a|an|the)\s+/i, "");
  const end = s.search(/\.(?=\s+[A-Z]|\s*$)|;|\s[-–—]\s/);
  if (end >= 0) s = s.slice(0, end);
  // A comma that opens a new clause ends the description; a comma in a list or a place name does not.
  s = s.replace(/,\s+(?:which|who|to|as|and its|with|in a|via|after|before|announced|closed|financed|led|backed|[a-z]+ing)\b.*$/, "");
  const words = s.split(" ");
  if (words.length > MAX_DESC_WORDS) {
    let cut = -1;
    for (const m of s.matchAll(/\s+(?:for|with|that|which|who|serving|offering|providing|receiving|based|headquartered|founded|across|around|throughout|to)\s+/g)) {
      const n = s.slice(0, m.index).split(" ").length;
      if (n >= 2 && n <= MAX_DESC_WORDS) cut = m.index ?? -1;
    }
    s = cut > 0 ? s.slice(0, cut) : words.slice(0, MAX_DESC_WORDS).join(" ");
    while (TAIL.test(s)) s = s.replace(TAIL, "");
  }
  s = s.replace(/[,:]$/, "").trim();
  return s.split(" ").length >= 2 && s.length <= 90 ? s : null;
}

/**
 * What the target does, in a few words. Uses `target_desc` when the desk supplied one;
 * otherwise lifts the clause after the target's name in the summary ("…acquired Acme, a
 * distributor of garage door parts for…") or just before it ("…acquired microphone maker Acme").
 * Returns null when the summary has no such clause: the ledger then prints the summary itself.
 */
export function targetDesc(d: Pick<DealRow, "target" | "summary"> & { target_desc?: string | null }): string | null {
  if (clean(d.target_desc)) return clean(d.target_desc);
  const s = clean(d.summary);
  if (!s) return null;
  for (const name of targetNames(d.target)) {
    const i = s.toLowerCase().indexOf(name.toLowerCase());
    if (i < 0) continue;
    const after = s.slice(i + name.length).match(/^(?:\s+[A-Z][\w&.'-]*){0,3},\s+((?:an?|the|which)\s+.+)$/);
    if (after) {
      const t = trimDesc(after[1].replace(/^which\s+/i, ""));
      if (t) return t;
    }
    const before = s.slice(0, i).match(/\b(?:acquired|acquires|bought|buys|purchased|sold|sells|backed|recapitalized)\s+((?:[a-z0-9][\w&.'-]*\s+){2,7})$/);
    if (before && !/\b(stake|investment|interest|majority|minority|control|combination|acquisition|assets|portfolio)\b/i.test(before[1]) && !/\b(in|of|to|from|with|the|a|an|its)\s*$/i.test(before[1])) {
      const t = trimDesc(before[1]);
      if (t) return t;
    }
    return null;
  }
  return null;
}

const SELLER: Record<string, string> = { founder: "Founder seller", family: "Family seller", sponsor: "Sponsor seller", corporate: "Corporate carve-out", management: "Management seller" };

const shortDay = (ymd: string) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};

/** The data line under a deal: sector, state, seller, disclosed figures, advisors, lender. Blanks are skipped. */
export function dealData(d: DealRow, opts: { sector?: boolean } = {}): string[] {
  const seller = clean(d.seller_type).toLowerCase();
  const first = d.first_seen ? shortDay(d.first_seen) : "";
  return [
    opts.sector === false || /^other$/i.test(clean(d.sector)) ? "" : clean(d.sector),
    clean(d.hq_state),
    seller && seller !== "unknown" ? SELLER[seller] ?? `${seller[0].toUpperCase()}${seller.slice(1)} seller` : "",
    d.enterprise_value_millions ? `EV ${money(d.enterprise_value_millions)}` : "",
    d.ebitda_millions ? `EBITDA ${money(d.ebitda_millions)}` : "",
    ((m) => (m ? `${m.x.toFixed(1)}x EV/EBITDA${m.implied ? " implied" : ""}` : ""))(multipleOf(d)),
    clean(d.advisors) ? `Advisors: ${clean(d.advisors)}` : "",
    clean(d.lender) ? `Lender: ${clean(d.lender)}` : "",
    first ? `First here ${first}` : "",
  ].filter(Boolean);
}

function verbFor(d: DealRow): string {
  switch (d.deal_type) {
    case "add-on": return "adds";
    case "growth": return "invests in";
    case "recap": return "recapitalizes";
    case "exit": {
      // Some exits are stored under the buying sponsor. Say "exits" only when the sponsor is the one leaving.
      const s = clean(d.summary).toLowerCase();
      const sponsor = clean(d.sponsor).toLowerCase();
      return sponsor && s.startsWith(sponsor) && /^\s+(has\s+)?(acquired|acquires|bought|buys|purchased|(has\s+)?agreed to (buy|acquire|purchase)|signed an agreement to (buy|acquire)|announced (an )?agreement to (buy|acquire))\b/.test(s.slice(sponsor.length)) ? "buys" : "exits";
    }
    default: return "buys";
  }
}

export interface LedgerEntry {
  deal: DealRow;
  /** The sponsor. Empty inside a block that already names it. */
  buyer: string;
  /** The platform an add-on was made through, when there is one. */
  via: string | null;
  verb: string;
  target: string;
  /** What the target does, in a few words; null when the summary gave none. */
  desc: string | null;
  /** The summary sentence, printed only when there is no short description. */
  note: string | null;
  /** Platform, Add-on, Exit, Growth... */
  type: string;
  data: string[];
  take: string | null;
  /** Detail box lines: the lead deal and scoops only. */
  file: string[];
  lead: boolean;
}

export interface LedgerBlock {
  /** "sponsor": several add-ons by one sponsor. "sector": Friday's deals grouped by sector. */
  kind: "plain" | "sponsor" | "sector";
  heading: string | null;
  entries: LedgerEntry[];
}

export type GroupKey = "platforms" | "addons" | "exits";
export interface LedgerGroup {
  key: GroupKey; label: string; count: number; blocks: LedgerBlock[];
  /** "13 platforms, 2 growth investments, 1 carve-out" when the group mixes deal types, so its count squares with the rundown. Empty otherwise. */
  detail: string;
}

const GROUP_OF: Record<string, GroupKey> = { "add-on": "addons", exit: "exits" };
const NOT_DISCLOSED = /[;,]?\s*(the )?(financial )?terms (of the (deal|transaction) )?(were|are) not disclosed\.?\s*$/i;
// Sector blocks start at this many deals in a Friday group; below it the sector sits on the data line.
const SECTOR_BLOCKS_FROM = 6;

function entry(d: DealRow, o: { buyer?: boolean; sector?: boolean } = {}): LedgerEntry {
  const desc = targetDesc(d);
  const summary = clean(d.summary).replace(NOT_DISCLOSED, ".");
  const platform = clean(d.platform);
  return {
    deal: d,
    buyer: o.buyer === false ? "" : clean(d.sponsor),
    via: d.deal_type === "add-on" && platform ? platform : null,
    verb: verbFor(d),
    target: clean(d.target),
    desc,
    note: desc || !summary ? null : summary,
    type: DEAL_TYPE_LABEL[d.deal_type] ?? "Deal",
    data: dealData(d, { sector: o.sector }),
    take: clean(d.editor_take) || null,
    file: d.featured || d.below_radar ? (d.file ?? []).map(clean).filter(Boolean) : [],
    lead: !!d.featured,
  };
}

function bySector(deals: DealRow[]): LedgerBlock[] {
  const buckets = new Map<string, DealRow[]>();
  for (const d of deals) {
    const k = clean(d.sector) || "Other";
    buckets.set(k, [...(buckets.get(k) ?? []), d]);
  }
  return [...buckets.entries()]
    .sort((a, b) => Number(a[0] === "Other") - Number(b[0] === "Other") || b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([sector, list]) => ({ kind: "sector" as const, heading: sector, entries: list.map((d) => entry(d, { sector: false })) }));
}

const TYPE_WORD: [DealRow["deal_type"], string, string][] = [
  ["platform", "platform", "platforms"], ["add-on", "add-on", "add-ons"], ["exit", "exit", "exits"],
  ["growth", "growth investment", "growth investments"], ["carve-out", "carve-out", "carve-outs"], ["recap", "recap", "recaps"],
];
/** The deals the ledger prints: a row needs a sponsor and a target. Every count in an issue starts here. */
export const ledgerDeals = (deals: DealRow[] | null | undefined): DealRow[] => (deals ?? []).filter((d) => d && clean(d.sponsor) && clean(d.target));
/** ["13 platforms", "24 add-ons", ...] in a fixed order; a type we have no word for is counted as "other". */
function typeCounts(deals: DealRow[]): string[] {
  const out = TYPE_WORD.map(([t, one, many]) => [deals.filter((d) => d.deal_type === t).length, one, many] as const).filter(([k]) => k > 0).map(([k, one, many]) => plural(k, one, many));
  const other = deals.filter((d) => !TYPE_WORD.some(([t]) => t === d.deal_type)).length;
  if (other) out.push(`${other} other`);
  return out;
}

/**
 * The deal ledger: platforms (with growth, recaps and carve-outs), add-ons, exits. Order within
 * a group is the issue's own. A sponsor with several add-ons gets one block; on Fridays a long
 * group is split by sector.
 */
export function dealGroups(deals: DealRow[] | null | undefined, weekly = false): LedgerGroup[] {
  const all = ledgerDeals(deals);
  const of = (k: GroupKey) => all.filter((d) => (GROUP_OF[d.deal_type] ?? "platforms") === k);
  const plain = (list: DealRow[]): LedgerBlock[] =>
    !list.length ? [] : weekly && list.length >= SECTOR_BLOCKS_FROM ? bySector(list) : [{ kind: "plain", heading: null, entries: list.map((d) => entry(d)) }];

  const platforms = of("platforms");
  const addons = of("addons");
  const exits = of("exits");

  const sponsors = new Map<string, DealRow[]>();
  for (const d of addons) {
    const k = clean(d.sponsor).toLowerCase();
    sponsors.set(k, [...(sponsors.get(k) ?? []), d]);
  }
  const serial = [...sponsors.values()].filter((l) => l.length > 1);
  const serialSet = new Set(serial.flat());
  const addonBlocks: LedgerBlock[] = [
    ...serial.map((list) => ({ kind: "sponsor" as const, heading: clean(list[0].sponsor), entries: list.map((d) => entry(d, { buyer: false })) })),
    ...plain(addons.filter((d) => !serialSet.has(d))),
  ];

  const onlyPlatforms = platforms.every((d) => d.deal_type === "platform");
  const groups: LedgerGroup[] = [
    { key: "platforms", label: onlyPlatforms ? "Platforms" : "Platforms and new investments", count: platforms.length, blocks: plain(platforms), detail: onlyPlatforms ? "" : typeCounts(platforms).join(", ") },
    { key: "addons", label: "Add-ons", count: addons.length, blocks: addonBlocks, detail: "" },
    { key: "exits", label: "Exits", count: exits.length, blocks: plain(exits), detail: "" },
  ];
  return groups.filter((g) => g.count > 0);
}

// ---- the short deals section ---------------------------------------------------
//
// Subscribers get the day's few deals worth reading, one or two short lines each, and every
// other deal as a name on one strip. The full ledger (dealGroups) stays on the web issue page.

/** EV/EBITDA: the disclosed multiple, or EV over EBITDA when both are disclosed. */
export function multipleOf(d: Pick<DealRow, "ev_ebitda_multiple" | "enterprise_value_millions" | "ebitda_millions">): { x: number; implied: boolean } | null {
  if (d.ev_ebitda_multiple) return { x: Number(d.ev_ebitda_multiple), implied: false };
  const ev = Number(d.enterprise_value_millions), e = Number(d.ebitda_millions);
  return ev > 0 && e > 0 ? { x: ev / e, implied: true } : null;
}

/** "EV $264M · 11.8x EBITDA": the price line, empty when nothing was disclosed. */
export function priceLine(d: DealRow): string[] {
  const m = multipleOf(d);
  return [
    d.enterprise_value_millions ? money(d.enterprise_value_millions) : "",
    m ? `${m.x.toFixed(1)}x EBITDA${m.implied ? " implied" : ""}` : "",
    !m && d.ebitda_millions ? `EBITDA ${money(d.ebitda_millions)}` : "",
  ].filter(Boolean);
}

/** The take cut to its first sentence, when that sentence is short enough to read at a glance. */
export function hook(t: string | null | undefined): string | null {
  const s = clean(t);
  if (!s) return null;
  const first = s.match(/^.+?[.!?](?=\s+[A-Z"']|\s*$)/)?.[0] ?? s;
  return first.split(" ").length <= 22 ? endStop(first) : null;
}

export interface TopItem {
  /** A tracked deal, or a deal only this letter has (below the radar). */
  kind: "deal" | "scoop";
  score: number;
  /** "Chorus Aviation buys", without the target. Scoops carry their whole headline here. */
  lead: string;
  target: string | null;
  desc: string | null;
  url: string | null;
  /** Short facts under the line: type, state, price, multiple, Only here. */
  data: string[];
  hook: string | null;
  /** The deal's full write-up on the site, when the desk wrote one: the email prints its short version and links to it. */
  story: StoryRef | null;
  deal?: DealRow;
  scoop?: RadarItem;
}

/** A story reference that can be printed: it has an address on the site, a headline and a short version. */
export function storyOf(x: { story?: StoryRef | null } | null | undefined): StoryRef | null {
  const s = x?.story;
  return s && /^\/deals\/[a-z0-9-]+$/.test(s.path ?? "") && clean(s.headline) && clean(s.brief) ? s : null;
}

export interface StripItem { sponsor: string; targets: string[] }

export interface CompactDeals {
  top: TopItem[];
  /** Add-ons that did not make the top list, one item per sponsor. */
  addons: StripItem[];
  /** Everything else that did not make it. */
  others: StripItem[];
  /** Deals in the issue, scoops included. */
  total: number;
  /** True when the lead deal is told in the Lede and so left out of the list. */
  leadInLede: boolean;
}

export const TOP_DAILY = 5;
export const TOP_WEEKLY = 8;

/**
 * What makes a deal worth a line of its own, in order: a price, a sponsor exit, a new platform
 * (or carve-out, growth, recap), a deal no one else carried. Add-ons rank on price or exclusivity
 * alone. A deal the desk wrote up in full outranks one it did not. Ties keep the issue's own order.
 */
export function dealScore(d: DealRow): number {
  let s = 0;
  if (d.enterprise_value_millions || d.ev_ebitda_multiple) s += 4;
  if (d.deal_type === "exit") s += 3;
  else if (d.deal_type !== "add-on" && d.deal_type !== "other") s += 2;
  if (d.below_radar || d.first_seen) s += 1;
  if (clean(d.editor_take)) s += 1;
  if (storyOf(d)) s += 2;
  return s;
}

const SCOOP_SCORE = 3;
/** Below-the-radar items that are deals. A signal whose "company" is a heading off a portfolio page ("X adds Other") is not one. */
export const realScoops = (list: RadarItem[] | null | undefined): RadarItem[] =>
  (list ?? []).filter((r) => r && clean(r.headline) && !FILE_NAME.test(clean(r.headline)) && !(r.confirmed === false && NOT_A_COMPANY.test(clean(r.headline))));
// A "company" that is the name of an image on a portfolio page ("Evergate logo.png").
const FILE_NAME = /\b[\w-]+\.(png|jpe?g|svg|gif|webp|avif|ico|pdf)\b|\blogo\b\s*$/i;
const NOT_A_COMPANY = /\badds (other|logistics|infrastructure|healthcare|health care|industrials?|services|business services|financial services|technology|software|consumer|energy|manufacturing|real estate|portfolio|companies|investments)\.?$/i;
const short = (t: string) => clean(t.replace(/\s*\(.*?\)/g, ""));

function stripOf(list: DealRow[]): StripItem[] {
  const by = new Map<string, StripItem>();
  for (const d of list) {
    // Readers follow sponsors, not the names of their platforms.
    const name = clean(d.sponsor);
    const k = name.toLowerCase();
    const item = by.get(k) ?? { sponsor: name, targets: [] };
    item.targets.push(short(d.target));
    by.set(k, item);
  }
  return [...by.values()].sort((a, b) => b.targets.length - a.targets.length);
}

export function compactDeals(c: Pick<NewsletterContentV2, "deal_tracker" | "below_radar" | "edition" | "editors_note">, cap?: number): CompactDeals {
  const deals = (c.deal_tracker ?? []).filter((d) => d && clean(d.sponsor) && clean(d.target));
  // An item the Lede already tells is not run again in the list.
  const told = Boolean(c.editors_note?.paragraphs?.length);
  const scoops = realScoops(c.below_radar).filter((r) => !(told && r.lead));
  const n = cap ?? (c.edition === "weekly" ? TOP_WEEKLY : TOP_DAILY);
  const leadInLede = Boolean(c.editors_note?.paragraphs?.length) && deals.some((d) => d.featured);
  const pool = deals.filter((d) => !(leadInLede && d.featured));

  type Ranked = TopItem & { order: number };
  const candidates: Ranked[] = [
    ...pool.map((d, i): Ranked => {
      const e = entry(d);
      const who = e.via ? `${e.via} (${e.buyer})` : e.buyer;
      return {
        order: i, kind: "deal", score: dealScore(d), deal: d,
        lead: `${who} ${e.verb}`, target: e.target, desc: e.desc, url: d.source_url ?? null,
        data: [e.type, clean(d.hq_state), ...priceLine(d), d.below_radar ? "Only here" : d.first_seen ? `First here ${shortDay(d.first_seen)}` : ""].filter(Boolean),
        hook: hook(d.editor_take), story: storyOf(d),
      };
    }),
    // Scoops come before deals that score the same: they are the reporting no one else has.
    ...scoops.map((r, j): Ranked => ({
      order: -1 - j, kind: "scoop", score: SCOOP_SCORE + (storyOf(r) ? 2 : 0), scoop: r, story: storyOf(r),
      lead: short(r.headline).replace(/\.$/, ""), target: null, desc: null, url: null,
      // The body's first line only when the headline is short enough to need it.
      data: ["Only here"], hook: hook((r as RadarItem & { take?: string }).take) ?? (short(r.headline).split(" ").length <= 12 ? hook(r.body) : null),
    })),
  ];
  const top: TopItem[] = [...candidates]
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, n)
    .map(({ order: _o, ...t }) => t);
  const chosen = new Set(top.map((t) => t.deal).filter(Boolean));
  const rest = pool.filter((d) => !chosen.has(d));
  return {
    top,
    addons: stripOf(rest.filter((d) => d.deal_type === "add-on")),
    others: stripOf(rest.filter((d) => d.deal_type !== "add-on")),
    total: deals.length + scoops.length,
    leadInLede,
  };
}

/** "Peak Rock Capital buys Action Industries, distributor of garage door components." */
export function dealSentence(d: DealRow): string {
  const e = entry(d);
  const who = e.via ? `${e.via} (${e.buyer})` : e.buyer;
  const price = d.enterprise_value_millions ? ` EV ${money(d.enterprise_value_millions)}.` : "";
  return `${endStop(`${who} ${e.verb} ${e.target}${e.desc ? `, ${e.desc}` : ""}`)}${price}`;
}

// ---- funds ---------------------------------------------------------------------

export interface FundEntry {
  fund: FundRow;
  firm: string;
  name: string;
  /** Strategy and headquarters, when known. `firm` is empty when the fund's name already opens with it. */
  sub: string;
  /** "$270M": raised when known, otherwise the target. */
  amount: string;
  /** "of $175M target", or "target" when only the target is known. */
  against: string;
  status: string;
  /** "54% over target" when the raise beat it. */
  over: string;
}

const pctOver = (f: FundRow) => (f.raised_millions && f.target_millions && f.raised_millions > f.target_millions ? Math.round((f.raised_millions / f.target_millions - 1) * 100) : 0);

export function fundLedger(funds: FundRow[] | null | undefined): FundEntry[] {
  const seen = new Set<string>();
  return (funds ?? []).filter((f) => {
    if (!f || !(clean(f.firm) || clean(f.fund_name))) return false;
    const k = `${clean(f.firm)}|${clean(f.fund_name)}`.toLowerCase();
    return seen.has(k) ? false : !!seen.add(k);
  }).map((f) => {
    const over = pctOver(f);
    const firm = clean(f.firm), name = clean(f.fund_name);
    return {
      fund: f,
      firm: !name || name.toLowerCase().startsWith(firm.toLowerCase()) ? "" : firm,
      name: name || firm,
      // A strategy may carry a note on where the row came from ("per Form D"); that never prints.
      sub: [clean(clean(f.strategy).replace(/\s*\((?:per|via|from)\s[^)]*\)/gi, "")), clean(f.headquarters)].filter(Boolean).join(" \u00b7 "),
      amount: f.raised_millions ? money(f.raised_millions) : f.target_millions ? money(f.target_millions) : "",
      against: f.raised_millions && f.target_millions ? `of ${money(f.target_millions)} target` : !f.raised_millions && f.target_millions ? "target" : "",
      status: FUND_STATUS_LABEL[f.status] ?? "Update",
      over: over > 0 ? `${over}% over target` : "",
    };
  });
}

/** How many funds the email prints. The site's fund page keeps every one. */
export const EMAIL_FUNDS = 10;
// Feeder, offshore and co-invest vehicles: filings a reader does not think of as a fund raise.
const VEHICLE = /\b(offshore|feeder|blocker|parallel|aggregator|issuer|spv|spc|co-?invest(ment)?|series|sidecar|access|holdings?)\b|\bCF\b|,\s*I\.?$/i;

/**
 * The funds worth a line in the email, at most EMAIL_FUNDS, and how many were left for the site.
 * Out: vehicles that are not a fund raise, funds over $1B (not this letter's market), and rows
 * with no amount at all. Then closes before first closes before funds in market, largest first.
 * The Dec 25 issue carried 110 fund rows, most of them raw filings; they filled 82,000 characters
 * of the email and pushed it past the point where Gmail cuts a message off.
 */
export function emailFunds(funds: FundRow[] | null | undefined, cap = EMAIL_FUNDS): { shown: FundRow[]; more: number } {
  const all = fundLedger(funds).map((x) => x.fund);
  const size = (f: FundRow) => f.raised_millions ?? f.target_millions ?? 0;
  const rank = (f: FundRow) => (f.status === "final_close" || f.status === "oversubscribed" ? 0 : f.status === "first_close" ? 1 : 2);
  // One line per raise: the same close often arrives from three places under three names.
  const seen = new Set<string>();
  const fit = all.filter((f) => size(f) > 0 && size(f) < 1000 && !VEHICLE.test(`${clean(f.firm)} ${clean(f.fund_name)}`))
    .filter((f) => { const k = `${clean(f.firm).toLowerCase()}|${size(f)}`; return seen.has(k) ? false : Boolean(seen.add(k)); });
  // A list that fits is printed as it stands.
  if (all.length <= cap) return { shown: all, more: 0 };
  const shown = [...fit].sort((a, b) => rank(a) - rank(b) || size(b) - size(a)).slice(0, cap);
  return { shown, more: all.length - shown.length };
}

export function fundSentence(f: FundRow): string {
  const firm = clean(f.firm), fund = clean(f.fund_name);
  const name = !fund ? firm : !firm || fund.toLowerCase().startsWith(firm.split(" ")[0].toLowerCase()) ? fund : `${fund} (${firm})`;
  const raised = f.raised_millions ? money(f.raised_millions) : "";
  const target = f.target_millions ? money(f.target_millions) : "";
  const over = pctOver(f);
  if (f.status === "final_close" || f.status === "oversubscribed") {
    if (!raised) return `${name} holds its final close.`;
    return `${name} closes at ${raised}${over > 0 ? `, ${over}% over its ${target} target` : target ? ` against a ${target} target` : ""}.`;
  }
  if (f.status === "first_close") return `${name} holds a first close${raised ? ` at ${raised}` : ""}${target ? ` toward ${target}` : ""}.`;
  if (f.status === "launched") return `${name} is in market${target ? `, targeting ${target}` : ""}.`;
  return raised ? `${name}: ${raised} raised.` : endStop(name);
}

// ---- people --------------------------------------------------------------------

export interface PeopleGroup { firm: string | null; moves: { text: string; url: string | null }[] }

const MOVE_VERB = /\s+(appoints|names|promotes|hires|adds|welcomes|taps|elevates|announces|expands|strengthens|bolsters|recruits|replaces|selects)\s+/i;
const PUBLISHER_TAIL = /\s+[-–|]\s+(?:[A-Z0-9][\w.&']*\s?){1,4}$/;
const PUBLISHER = /—|wire|news|journal|times|pulse|post|pe hub|professional|reuters|bloomberg|tracker/i;
const ROUNDUP = /^\d+ more moves? today$/i;
// The team-page watcher's own rows: "Promotion — Principal at Acme Capital, previously Vice President. ..."
// A headline that never names the firm ("Private equity firm names new hire, promotions") gives the
// reader nothing: there is no firm to print beside the move. Such a row is left out.
const NO_NAME = /^(an?\s+|the\s+)?((local|regional|national|global|boutique|middle[- ]market|lower[- ]middle[- ]market|[a-z]+-based)\s+)*(private equity|pe|buyout|growth equity|venture capital|vc|investment|investment banking|asset management|wealth management|alternative asset|credit)?\s*(firm|company|group|shop|fund|investor|sponsor|manager|bank|lender)$/i;
export const namesNoFirm = (firm: string | null | undefined): boolean => !!firm && NO_NAME.test(clean(firm));
const WATCH = /^(Promotion|Hire|Departure)\s+—\s+(.+?) at (.+?)(?:, previously (.+?))?\.(?:\s|$)/;

function headline(title: string, url: string | null): { firm: string | null; text: string; url: string | null } {
  const t = clean(title).replace(PUBLISHER_TAIL, "");
  const m = t.match(MOVE_VERB);
  if (m && m.index && m.index > 2 && t.slice(0, m.index).split(" ").length <= 8) {
    const rest = t.slice(m.index).trim();
    return { firm: t.slice(0, m.index).trim(), text: `${rest[0].toUpperCase()}${rest.slice(1)}`, url };
  }
  return { firm: null, text: t, url };
}

/** People moves as a table: one row per firm, its moves beside it. A headline we cannot split runs whole. */
export function peopleByFirm(items: Article[] | null | undefined): PeopleGroup[] {
  const rows: { firm: string | null; text: string; url: string | null }[] = [];
  for (const a of items ?? []) {
    if (!a || !clean(a.title)) continue;
    const title = clean(a.title), summary = clean(a.summary);
    if (ROUNDUP.test(title)) {
      const parts = summary.split(/;\s+/).map(clean).filter(Boolean);
      if (summary.length >= 1390) parts.pop(); // the roundup is capped; its last entry may be cut mid-word
      for (const p of parts) {
        const m = p.match(/^(.+?)\s+\(([^()]+)\)$/);
        if (m && !MOVE_VERB.test(` ${m[1]} `) && m[1].split(" ").length <= 5 && !PUBLISHER.test(m[2])) rows.push({ firm: m[2], text: m[1], url: null });
        else rows.push(headline(m && PUBLISHER.test(m[2]) ? m[1] : p, null));
      }
      continue;
    }
    const w = summary.match(WATCH);
    if (w) {
      const [, kind, role, firm, was] = w;
      const text = kind === "Promotion" ? `${title}, promoted to ${role}${was ? ` from ${was}` : ""}` : kind === "Hire" ? `${title} joins as ${role}` : `${title}, ${role}, has left`;
      rows.push({ firm, text, url: a.source_url ?? null });
      continue;
    }
    rows.push(headline(title, a.source_url ?? null));
  }
  for (let i = rows.length - 1; i >= 0; i--) if (namesNoFirm(rows[i].firm)) rows.splice(i, 1);
  const groups: PeopleGroup[] = [];
  const at = new Map<string, PeopleGroup>();
  for (const r of rows) {
    const move = { text: r.text, url: r.url };
    const key = r.firm?.toLowerCase();
    const g = key ? at.get(key) : undefined;
    if (g) { g.moves.push(move); continue; }
    const made: PeopleGroup = { firm: r.firm, moves: [move] };
    groups.push(made);
    if (key) at.set(key, made);
  }
  return groups;
}

// ---- rundown -------------------------------------------------------------------

/**
 * "7 deals today: 3 platforms, 1 add-on, 3 growth investments." The number is the ledger's own, so
 * it matches the Deals heading below it; scoops, which print in their own section, follow as
 * "Plus 1 reported only here." Empty when the issue has no deals.
 */
export function dealCountLine(c: Pick<NewsletterContentV2, "deal_tracker" | "below_radar" | "edition">): string {
  const deals = ledgerDeals(c.deal_tracker);
  const scoops = realScoops(c.below_radar).length;
  const n = deals.length;
  if (!n && !scoops) return "";
  const when = c.edition === "weekly" ? " this week" : c.edition === "special" ? "" : " today";
  if (!n) return `${plural(scoops, "deal")}${when}, reported only here.`;
  const kinds = typeCounts(deals);
  const head = `${plural(n, "deal")}${when}`;
  const line = n > 1 && kinds.length ? `${head}: ${kinds.join(", ")}.` : `${head}.`;
  return scoops ? `${line} Plus ${scoops} reported only here.` : line;
}

/**
 * The three lines at the top of an issue: the deal count, then the two biggest items. Built from
 * what the issue already holds (lead deal, a scoop, the largest priced deal, a fund close, people).
 * Fewer lines when the issue holds less; none when it holds nothing.
 */
export function rundown(c: NewsletterContentV2): string[] {
  const deals = ledgerDeals(c.deal_tracker);
  const lines: string[] = [];
  const add = (s: string) => { const t = clean(s); if (t && lines.length < 3 && !lines.includes(t)) lines.push(t); };

  add(dealCountLine(c));
  const lead = deals.find((d) => d.featured) ?? deals[0];
  if (lead) add(dealSentence(lead));
  const scoop = realScoops(c.below_radar)[0];
  if (scoop?.headline) add(endStop(clean(scoop.headline)));
  const priced = deals.filter((d) => d !== lead && d.enterprise_value_millions).sort((a, b) => (b.enterprise_value_millions ?? 0) - (a.enterprise_value_millions ?? 0))[0];
  if (priced) add(dealSentence(priced));
  const funds = (c.fund_tracker ?? []).filter((f) => f && (clean(f.firm) || clean(f.fund_name)));
  const fund = [...funds].sort((a, b) => (b.raised_millions ?? 0) - (a.raised_millions ?? 0))[0];
  if (fund) add(fundSentence(fund));
  const people = peopleByFirm(c.people_moves);
  if (people.length) {
    const firms = people.map((g) => g.firm).filter((f): f is string => !!f).slice(0, 3);
    const n = people.reduce((s, g) => s + g.moves.length, 0);
    // Name the firms only when every move has one; "2 moves at Acme" is wrong when one is elsewhere.
    const all = people.every((g) => g.firm);
    const at = !all ? "" : firms.length > 1 ? `${firms.slice(0, -1).join(", ")} and ${firms[firms.length - 1]}` : firms[0];
    add(`People: ${plural(n, "move")}${at ? ` at ${at}` : ""}.`);
  }
  const second = deals.find((d) => d !== lead && d !== priced);
  if (second) add(dealSentence(second));
  return lines;
}
