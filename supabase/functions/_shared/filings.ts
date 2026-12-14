// Matching SEC Form D filings to the sponsors on the watchlist.
//
// A sponsor that closes a deal with co-investors files a Form D for the vehicle that holds it,
// usually within fifteen days of the first dollar in, and usually under a name that gives the
// deal away: "Meaningful Partners Fresh Kitchen Co-Investment LP", "Renovo Kelley Create
// Aggregator, LP". No release is required and often none follows. These rules tie a filing to a
// watchlist sponsor two ways: by the issuer's name, and by the people named on the filing.
//
// Everything here is pure, so it is tested without EDGAR or the database
// (_shared/tests/filings_test.ts).

export interface WatchFirm { id: string; name: string; headquarters?: string | null; team?: string[] }
export interface Filing {
  issuer: string; fundType: string | null; industry: string | null; state: string;
  total: number | null; sold: number | null; related: string[];
  isAmendment?: boolean; firstSale?: string | null; filedAt?: string | null;
}
export type SignalKind = "fund" | "deal_vehicle" | "portfolio_company" | "other";
export interface FilingMatch {
  firmId: string; firm: string;
  basis: "name" | "people" | "name+people";
  confidence: "high" | "medium";
  kind: SignalKind; dealName: string | null;
}

// ---------- parsing the filing ----------

const pick = (xml: string, tag: string): string | null => {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1].trim() : null;
};
const num = (s: string | null): number | null => {
  if (!s) return null;
  const n = Number(s.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const unescape = (s: string) => s.replace(/&amp;/g, "&").replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");

export interface ParsedFiling extends Filing { country: string; indefinite: boolean }

/** The fields of a Form D's primary_doc.xml that the fund tracker and the matcher use. */
export function parseFormD(xml: string, fallbackIssuer = ""): ParsedFiling {
  const issuerBlock = pick(xml, "primaryIssuer") ?? xml;
  const address = pick(issuerBlock, "issuerAddress") ?? "";
  const offering = pick(xml, "totalOfferingAmount");
  const related = [...xml.matchAll(/<relatedPersonInfo>([\s\S]*?)<\/relatedPersonInfo>/gi)].map((m) => {
    const first = pick(m[1], "firstName") ?? "", last = pick(m[1], "lastName") ?? "";
    return unescape(`${first} ${last}`.replace(/\s+/g, " ").trim());
  }).filter((n) => n.length >= 3 && !/^(n\/?a|none)\b/i.test(n));
  return {
    issuer: unescape(pick(issuerBlock, "entityName") ?? fallbackIssuer),
    fundType: pick(xml, "investmentFundType"),
    industry: pick(xml, "industryGroupType"),
    isAmendment: /<isAmendment>\s*true/i.test(xml),
    total: num(offering),
    sold: num(pick(xml, "totalAmountSold")),
    indefinite: offering !== null ? /indefinite/i.test(offering) : /Indefinite/i.test(xml),
    firstSale: (pick(xml, "dateOfFirstSale") ?? "").match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null,
    state: (pick(address, "stateOrCountry") ?? "").trim(),
    country: (pick(address, "stateOrCountryDescription") ?? "").trim(),
    related: [...new Set(related)].slice(0, 20),
  };
}

// ---------- names ----------

const LEGAL = new Set(["lp", "llc", "lllp", "llp", "ltd", "limited", "inc", "incorporated", "corp", "corporation", "plc", "scsp", "sca", "lc", "l", "p", "c"]);
// Words a sponsor's name ends with that say nothing about which sponsor it is.
const FIRM_TAIL = new Set(["capital", "partners", "partner", "equity", "group", "management", "investments", "investment", "holdings", "advisors", "advisers", "company", "co", "private", "growth", "ventures", "associates", "fund", "funds", "and", "the", "of"]);
// Words in a vehicle's name that describe the vehicle or its strategy, not the deal inside it.
const VEHICLE = new Set([
  ...FIRM_TAIL, "invest", "coinvest", "coinvestment", "coinvestors", "investors", "investor", "spv", "aggregator", "blocker", "splitter", "feeder", "master", "parallel",
  "sidecar", "rollover", "topco", "midco", "holdco", "parent", "buyer", "acquisition", "acquisitions", "acquiror", "vehicle", "series", "class", "qp", "aiv", "offshore", "onshore",
  "cayman", "delaware", "us", "usa", "international", "global", "tax", "exempt", "institutional", "employee", "employees", "executive", "friends", "family", "access",
  "opportunity", "opportunities", "special", "situations", "select", "value", "strategic", "tactical", "structured", "credit", "income", "debt", "lending", "mezzanine",
  "buyout", "buyouts", "small", "lower", "middle", "mid", "market", "cap", "core", "plus", "secondary", "secondaries", "continuation", "annex", "overage", "evergreen",
  "impact", "real", "estate", "property", "realty", "premier", "emerging", "healthcare", "technology", "industrial", "industrials", "consumer", "services", "energy",
  "infrastructure", "solutions", "development", "project", "program", "main", "principal", "principals", "carry", "gp", "general", "limited", "associates", "side", "car",
]);
// One-word sponsor names that are also everyday words. An issuer starting with one of these says nothing.
const COMMON = new Set([
  "alpha", "alpine", "apex", "atlas", "beacon", "bridge", "broadview", "catalyst", "cedar", "chicago", "compass", "cornerstone", "crescent", "eagle", "element", "evergreen",
  "falcon", "frontier", "gateway", "granite", "harbor", "harbour", "heritage", "horizon", "insight", "ionic", "jamestown", "juniper", "keystone", "legacy", "liberty", "lineage",
  "meridian", "midwest", "monument", "mosaic", "northern", "pacific", "paragon", "peloton", "pinnacle", "plural", "prairie", "recess", "redwood", "river", "riverside", "sierra",
  "southern", "spotlight", "summit", "sterling", "trinity", "unity", "vista", "waypoint", "western",
]);
const ROMAN = /^(?=[ivxl]+$)(x{0,3})(ix|iv|v?i{0,3})$/;
const CUE = /\b(co-?invest(ment|ors?)?|spv|aggregator|holdings|holdco|acquisition|investors|project|blocker|splitter|rollover|topco|midco|parent|buyer|sidecar|side car)\b/i;

interface Tok { raw: string; low: string }
/** Words of a name, with "&" read as "and", "Co-Invest" as one word, and legal endings kept (the caller drops them). */
export function words(name: string): Tok[] {
  return String(name || "").replace(/&/g, " and ").replace(/\bco-\s*invest/gi, "Coinvest").replace(/\bL\.\s*P\.?/g, "LP").replace(/\bL\.\s*L\.\s*C\.?/g, "LLC")
    .split(/[^A-Za-z0-9']+/).map((raw) => ({ raw, low: raw.toLowerCase().replace(/'/g, "") })).filter((t) => t.low.length > 0);
}
const core = (name: string): Tok[] => { const t = words(name).filter((w) => !LEGAL.has(w.low)); return t[0]?.low === "the" ? t.slice(1) : t; };

/** A firm's whole name and its distinctive lead-in: "Blue Point Capital Partners" → "blue point capital partners" and "blue point". */
export function firmKeys(name: string): { full: string; stem: string } {
  const t = core(name).map((w) => w.low);
  let end = t.length;
  while (end > 1 && FIRM_TAIL.has(t[end - 1])) end--;
  return { full: t.join(" "), stem: t.slice(0, end).join(" ") };
}

const STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA", hawaii: "HI",
  idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI",
  minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD",
  tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "district of columbia": "DC",
};
/** "Dallas, TX" or "Dallas, Texas" → "TX". */
export function hqState(hq: string | null | undefined): string | null {
  if (!hq) return null;
  const abbr = hq.match(/\b([A-Z]{2})\b(?!.*\b[A-Z]{2}\b)/)?.[1];
  if (abbr && Object.values(STATES).includes(abbr)) return abbr;
  const low = hq.toLowerCase();
  for (const [name, code] of Object.entries(STATES)) if (low.includes(name)) return code;
  return null;
}

/** "Robert J. Smith, Jr." and "Bob Smith" will not match; "Robert Smith" and "ROBERT J SMITH" will. */
export function personKey(name: string): string {
  const t = String(name || "").toLowerCase().replace(/[.,]/g, " ").split(/\s+/).filter((w) => w && !/^(jr|sr|ii|iii|iv|mr|mrs|ms|dr|cfa|cpa|esq|phd|mba)$/.test(w));
  if (t.length < 2) return "";
  return `${t[0]} ${t[t.length - 1]}`;
}

// ---------- the index and the match ----------

export interface FirmIndex {
  byFull: Map<string, WatchFirm>;
  byStem: Map<string, WatchFirm>;       // stems that belong to exactly one firm
  byPerson: Map<string, WatchFirm[]>;
  longest: number;
}

export function buildIndex(firms: WatchFirm[]): FirmIndex {
  const byFull = new Map<string, WatchFirm>(), stems = new Map<string, WatchFirm[]>(), prefixes = new Map<string, WatchFirm[]>(), byPerson = new Map<string, WatchFirm[]>();
  let longest = 1;
  for (const f of firms) {
    const { full, stem } = firmKeys(f.name);
    if (!full) continue;
    const t = full.split(" ");
    longest = Math.max(longest, t.length);
    if (t.length >= 2 && !byFull.has(full)) byFull.set(full, f);
    if (stem) stems.set(stem, [...(stems.get(stem) ?? []), f]);
    // "Curewell Capital Management" is also written "Curewell Capital": every lead-in longer
    // than the stem counts as the firm's name, so long as no other firm shares it.
    for (let n = Math.max(2, stem.split(" ").length + 1); n < t.length; n++) {
      const key = t.slice(0, n).join(" ");
      prefixes.set(key, [...(prefixes.get(key) ?? []), f]);
    }
    for (const p of f.team ?? []) { const k = personKey(p); if (k) byPerson.set(k, [...(byPerson.get(k) ?? []), f]); }
  }
  for (const [key, list] of prefixes) if (list.length === 1 && !byFull.has(key)) byFull.set(key, list[0]);
  const byStem = new Map<string, WatchFirm>();
  for (const [stem, list] of stems) if (list.length === 1) byStem.set(stem, list[0]);
  return { byFull, byStem, byPerson, longest };
}

const pooled = (f: Filing) => /pooled investment fund/i.test(f.industry ?? "") || Boolean(f.fundType);

interface NameHit { firm: WatchFirm; strength: "full" | "stem" | "word"; rest: Tok[] }
function nameHit(f: Filing, idx: FirmIndex): NameHit | null {
  const t = core(f.issuer);
  for (let n = Math.min(t.length, idx.longest); n >= 1; n--) {
    const key = t.slice(0, n).map((w) => w.low).join(" ");
    const full = idx.byFull.get(key);
    if (full) return { firm: full, strength: "full", rest: t.slice(n) };
    const stem = idx.byStem.get(key);
    if (!stem) continue;
    // A shared lead-in proves less than a whole name: "Blue Point Brewing LLC" is not Blue Point
    // Capital Partners. It counts only for an investment vehicle, never for an operating company.
    if (!pooled(f) && !CUE.test(f.issuer)) return null;
    if (n >= 2) return { firm: stem, strength: "stem", rest: t.slice(n) };
    if (key.length >= 6 && !COMMON.has(key)) return { firm: stem, strength: "word", rest: t.slice(n) };
    return null;
  }
  return null;
}

function peopleHit(f: Filing, idx: FirmIndex): { firm: WatchFirm; count: number } | null {
  const hits = new Map<string, { firm: WatchFirm; count: number }>();
  for (const k of new Set(f.related.map(personKey).filter(Boolean))) {
    for (const firm of idx.byPerson.get(k) ?? []) { const h = hits.get(firm.id) ?? { firm, count: 0 }; h.count++; hits.set(firm.id, h); }
  }
  const best = [...hits.values()].sort((a, b) => b.count - a.count);
  // Two people from one firm on one filing. One shared name is a coincidence often enough.
  return best[0] && best[0].count >= 2 && (best.length < 2 || best[1].count < best[0].count) ? best[0] : null;
}

/** What is left of a vehicle's name once the sponsor and the vehicle words are taken out: the deal. */
export function dealNameFrom(rest: Tok[]): string | null {
  const kept = rest.filter((w) => !VEHICLE.has(w.low) && !LEGAL.has(w.low) && !ROMAN.test(w.low) && !/^\d+$/.test(w.low) && !/^(19|20)\d{2}$/.test(w.low) && !(w.low.length === 1));
  if (!kept.length) return null;
  const name = kept.map((w) => w.raw).join(" ");
  return name.length >= 2 && name.length <= 60 ? name : null;
}

export function matchFiling(f: Filing, idx: FirmIndex): FilingMatch | null {
  const byName = nameHit(f, idx);
  const byPeople = peopleHit(f, idx);
  // A single distinctive word needs something else to agree: the firm's people on the filing,
  // the sponsor's home state, or (where we hold no home state) a name that is plainly a deal vehicle.
  if (byName?.strength === "word" && !(byPeople && byPeople.firm.id === byName.firm.id)) {
    const home = hqState(byName.firm.headquarters);
    const backed = home ? home === (f.state || "").toUpperCase() : CUE.test(f.issuer) && pooled(f);
    if (!backed) return byPeople ? fromPeople(f, byPeople.firm) : null;
  }
  if (byName) {
    const agree = byPeople?.firm.id === byName.firm.id;
    const dealName = dealNameFrom(byName.rest);
    const restText = byName.rest.map((w) => w.low).join(" ");
    const kind: SignalKind = !pooled(f) ? (agree ? "portfolio_company" : "other")
      : !dealName ? (/\bfund\b/.test(restText) || byName.rest.some((w) => ROMAN.test(w.low)) || /private equity|venture/i.test(f.fundType ?? "") ? "fund" : "other")
      : CUE.test(f.issuer) || !/\bfunds?\b/.test(restText) ? "deal_vehicle" : "fund";
    return {
      firmId: byName.firm.id, firm: byName.firm.name, basis: agree ? "name+people" : "name",
      confidence: byName.strength === "full" || agree ? "high" : "medium",
      kind, dealName: kind === "deal_vehicle" ? dealName : null,
    };
  }
  return byPeople ? fromPeople(f, byPeople.firm) : null;
}

function fromPeople(f: Filing, firm: WatchFirm): FilingMatch {
  const name = dealNameFrom(core(f.issuer));
  const kind: SignalKind = !pooled(f) ? "portfolio_company" : name && CUE.test(f.issuer) ? "deal_vehicle" : name ? "other" : "fund";
  return { firmId: firm.id, firm: firm.name, basis: "people", confidence: "high", kind, dealName: kind === "deal_vehicle" || kind === "portfolio_company" ? name : null };
}

// ---------- what the editor is told ----------

const money = (n: number | null) => (n === null ? null : n >= 1e6 ? `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : `$${Math.round(n / 1e3)}K`);

/** An Editor's Desk note for a filing that points at a deal. Null for funds and unclassified matches. */
export function signalFor(f: Filing, m: FilingMatch, filingUrl: string): { headline: string; body: string; url: string } | null {
  if (m.kind !== "deal_vehicle" && m.kind !== "portfolio_company") return null;
  if (!m.dealName) return null;
  const raised = [f.sold !== null ? `${money(f.sold)} sold` : "no sales reported yet", f.total !== null ? `of a ${money(f.total)} offering` : "", f.firstSale ? `first sale ${f.firstSale}` : ""].filter(Boolean).join(", ");
  const why = m.basis === "name" ? "the issuer's name" : m.basis === "people" ? "two or more of the firm's people named on the filing" : "the issuer's name and the firm's people named on the filing";
  const headline = m.kind === "deal_vehicle"
    ? `Filing: ${m.firm} vehicle for "${m.dealName}" (Form D)`
    : `Filing: ${m.firm} people on ${m.dealName}'s Form D`;
  const what = m.kind === "deal_vehicle"
    ? `"${f.issuer}" filed a Form D${f.isAmendment ? " amendment" : ""}${f.filedAt ? ` on ${f.filedAt.slice(0, 10)}` : ""}: ${raised}. The vehicle's name points at a deal called "${m.dealName}".`
    : `${f.issuer}${f.industry ? ` (${f.industry})` : ""} filed a Form D${f.isAmendment ? " amendment" : ""}${f.filedAt ? ` on ${f.filedAt.slice(0, 10)}` : ""}: ${raised}.`;
  const body = `${what} Matched to ${m.firm} by ${why} (${m.confidence} confidence).${f.related.length ? ` Named on the filing: ${f.related.slice(0, 6).join(", ")}.` : ""} Unconfirmed: a Form D records money raised, not a closed deal, and "${m.dealName}" may be a project name rather than the company's. Check before running.`;
  return { headline: headline.slice(0, 200), body: body.slice(0, 1000), url: filingUrl };
}
