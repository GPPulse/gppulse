// Who owns the acquirer. Most add-on releases are written by the platform company and never name
// its private equity owner: "Inszone Insurance Services acquires Joe W. McMullan Insurance". With
// no sponsor in the text the classifier scores the item low and the deal extractor skips it. On
// Dec 14, 2026 sixteen real add-ons were turned away for that one reason.
//
// We already hold the answer in two places: the tracker (every add-on row names a platform and its
// sponsor; every platform deal names a company and its buyer) and the portfolio pages firm watch
// reads each night (about 17,000 company names under 737 sponsors). This file joins the two into
// one lookup and finds those company names in a headline.
//
// The lookup is a memory, not a fact in the article. It can be stale: a company stays on a
// portfolio page for a while after it is sold. So what it gives the model is worded as a record
// with a date, the model is told the text wins when it names another owner, and a name that two
// unrelated sponsors both list is not used at all.
import { coKey } from "./tracker.ts";

export interface Owner {
  platform: string;            // the company, as we last saw it written
  sponsor: string;             // "A" or "A; B" for co-owners
  basis: "tracker" | "portfolio page" | "desk";
  as_of: string | null;        // YYYY-MM-DD: the deal's date, or the day the portfolio page was last read
}
export type PlatformIndex = Map<string, Owner>;

export interface TrackerRow { sponsor: string | null; target: string | null; platform: string | null; deal_type: string | null; announced_on: string | null; duplicate_of?: string | null }
export interface FirmRow { name: string; portfolio_names: unknown; portfolio_checked_at?: string | null }
export interface DeskRow { platform: string; sponsor: string; as_of?: string | null; active?: boolean | null }

// One common word, or a word every third company uses, matches half the internet.
const GENERIC = /^(group|holdings|partners|capital|solutions|services|systems|technologies|technology|industries|company|enterprises|international|global|america|american|national|united|premier|summit|apex|pinnacle|alliance|legacy|heritage|frontier|horizon|vertex|catalyst|momentum|elevate|evergreen|access|compass|keystone|liberty|patriot|pioneer|titan|atlas|phoenix|eagle|falcon|guardian|sterling|paramount|advantage|integrity|precision|quality|superior|standard|general|central|pacific|atlantic|midwest|southern|northern|eastern|western|first|one|portfolio|realized|current|exited|healthcare|software|energy|consumer|industrial|news|contact|about|team)$/;

/** The key a company is filed under, or "" when the name is too common to match on. */
export function platformKey(name: string | null | undefined): string {
  const raw = (name ?? "").replace(/\s*\(.*?\)\s*/g, " ").trim();
  const key = coKey(raw);
  if (key.length < 6 || key.length > 60 || !/[a-z]/.test(key)) return "";
  const words = key.split(" ");
  if (words.every((w) => GENERIC.test(w))) return "";
  if (words.length === 1 && key.length < 8) return "";
  return key;
}

const OWNING = new Set(["platform", "growth", "recap", "carve-out", "secondary"]);
const day = (d: string | null | undefined) => (d ?? "").slice(0, 10);

/**
 * Tracker first, then the desk's own entries, then portfolio pages.
 *  - an add-on row says its platform belongs to its sponsor;
 *  - a platform, growth, recap or carve-out row says its target now belongs to its sponsor;
 *  - an exit row says its target has left: later than any purchase we hold, it clears the entry,
 *    and a portfolio page that still lists the company does not bring it back.
 * A newer tracker row replaces an older one for the same company.
 */
export function buildPlatformIndex(deals: TrackerRow[], firms: FirmRow[], desk: DeskRow[] = [], opts: { pageMaxAgeDays?: number; now?: Date } = {}): PlatformIndex {
  const index: PlatformIndex = new Map();
  const sold = new Map<string, string>(); // key -> date of the exit
  const put = (name: string | null, sponsor: string | null, basis: Owner["basis"], as_of: string | null) => {
    const key = platformKey(name);
    const s = (sponsor ?? "").trim();
    if (!key || !s || !name) return;
    const prev = index.get(key);
    if (prev && prev.basis === basis && day(prev.as_of) > day(as_of)) return;
    index.set(key, { platform: name.replace(/\s+/g, " ").trim(), sponsor: s, basis, as_of: day(as_of) || null });
  };

  const rows = deals.filter((d) => !d.duplicate_of && d.sponsor).sort((a, b) => day(a.announced_on).localeCompare(day(b.announced_on)));
  for (const d of rows) {
    const type = (d.deal_type ?? "").toLowerCase();
    if (type === "exit") {
      const key = platformKey(d.target);
      if (key) { sold.set(key, day(d.announced_on)); index.delete(key); }
      continue;
    }
    if (d.platform) { put(d.platform, d.sponsor, "tracker", d.announced_on); sold.delete(platformKey(d.platform)); }
    else if (OWNING.has(type)) { put(d.target, d.sponsor, "tracker", d.announced_on); sold.delete(platformKey(d.target)); }
  }

  for (const r of desk) {
    if (r.active === false) { const k = platformKey(r.platform); if (k) { index.delete(k); sold.set(k, day(r.as_of) || "9999"); } continue; }
    const k = platformKey(r.platform);
    if (k) { index.delete(k); sold.delete(k); }
    put(r.platform, r.sponsor, "desk", r.as_of ?? null);
  }

  // Portfolio pages. A page not read in the last `pageMaxAgeDays` is too old to lean on.
  const now = (opts.now ?? new Date()).getTime();
  const maxAge = (opts.pageMaxAgeDays ?? 21) * 864e5;
  const listed = new Map<string, { name: string; sponsors: Set<string>; as_of: string }>();
  for (const f of firms) {
    if (!Array.isArray(f.portfolio_names) || !f.name) continue;
    const read = f.portfolio_checked_at ? new Date(f.portfolio_checked_at).getTime() : NaN;
    if (isNaN(read) || now - read > maxAge) continue;
    for (const raw of f.portfolio_names as unknown[]) {
      if (typeof raw !== "string") continue;
      const key = platformKey(raw);
      if (!key) continue;
      const e = listed.get(key) ?? { name: raw.replace(/\s+/g, " ").trim(), sponsors: new Set<string>(), as_of: day(f.portfolio_checked_at) };
      e.sponsors.add(f.name);
      listed.set(key, e);
    }
  }
  for (const [key, e] of listed) {
    if (index.has(key) || sold.has(key)) continue;
    // Two sponsors listing one distinctive name are co-investors. Two listing a short name, or
    // three listing any name, are more likely different companies: leave it out.
    if (e.sponsors.size > 2 || (e.sponsors.size === 2 && (key.split(" ").length < 2 || key.length < 10))) continue;
    index.set(key, { platform: e.name, sponsor: [...e.sponsors].sort().join("; "), basis: "portfolio page", as_of: e.as_of || null });
  }

  // Headlines shorten names: "Inszone Insurance" for Inszone Insurance Services. Each company is
  // also filed under its name without the trailing descriptor words, when what is left is still
  // distinctive and no other company on file shortens to the same thing.
  const short = new Map<string, Owner | null>();
  for (const [key, owner] of index) {
    const words = key.split(" ");
    while (words.length > 1 && TRAILING.test(words[words.length - 1])) {
      words.pop();
      const k = platformKey(words.join(" "));
      if (!k || index.has(k)) continue;
      short.set(k, short.has(k) && short.get(k)?.sponsor !== owner.sponsor ? null : owner);
    }
  }
  for (const [k, owner] of short) if (owner) index.set(k, owner);
  return index;
}
const TRAILING = /^(services|service|solutions|systems|technologies|technology|partners|international|global|usa|us|america|enterprises|industries|brands|companies|co|corp|inc|insurance|wealth|advisors|management|consulting|associates)$/;

const BUYS = /\b(acquir(?:es|ed|ing)|to acquire|acquisition of|completes?(?:d)? (?:the )?(?:acquisition|purchase)|buys|bought|purchas(?:es|ed)|merg(?:es|ed) with|adds|welcomes|joins forces with|expands (?:with|through|into))\b/i;

/**
 * The company on file that a headline names as the buyer: it has to come before the deal verb
 * ("Inszone acquires X", not "X acquired by Inszone's rival"). Longest name wins, so "Apella
 * Wealth" is matched as itself and not as some shorter name inside it. Null when the headline has
 * no deal verb, names no company on file, or already names that company's sponsor.
 */
export function findPlatform(title: string, index: PlatformIndex, body = ""): Owner | null {
  const head = (title ?? "").replace(/\s+/g, " ").trim();
  const verb = head.match(BUYS);
  if (!verb || verb.index === undefined) return null;
  // "Acme acquired by Inszone": the buyer follows the verb.
  const passive = /\bby\b/i.test(head.slice(verb.index + verb[0].length, verb.index + verb[0].length + 4));
  const side = passive ? head.slice(verb.index + verb[0].length) : head.slice(0, verb.index);
  const words = side.split(/\s+/).filter(Boolean).slice(0, 24);
  let best: Owner | null = null, bestLen = 0;
  for (let i = 0; i < words.length; i++) {
    if (!/^[A-Z0-9"'“(]/.test(words[i])) continue; // a company name starts with a capital
    for (let n = Math.min(6, words.length - i); n >= 1; n--) {
      const key = coKey(words.slice(i, i + n).join(" "));
      if (key.length <= bestLen) continue;
      const hit = index.get(key);
      if (hit) { best = hit; bestLen = key.length; break; }
    }
  }
  if (!best) return null;
  const text = `${head} ${body}`.toLowerCase();
  const named = best.sponsor.split(/\s*;\s*/).some((s) => {
    const stem = coKey(s).replace(/(\s+(capital|partners|equity|group|management|investments?|advisors|private|growth))+$/g, "").trim();
    return stem.length >= 4 && text.includes(stem);
  });
  return named ? null : best;
}

/** What the classifier is told. It asks for the owner in the summary, which is all the extractor reads. */
export function ownerNote(o: Owner): string {
  return `\n\nEditor's note: our records show ${o.platform} is a portfolio company of ${o.sponsor} (${o.basis}${o.as_of ? `, as of ${o.as_of}` : ""}). If ${o.platform} is the buyer and the text names no other owner, this is a sponsor-backed add-on: treat it as lower-middle-market deal flow, and in the summary describe ${o.platform} as backed by ${o.sponsor}. If the text names a different owner, or says ${o.platform} was sold, go by the text and ignore this note.`;
}

/** The same record for the deal extractor, one line under the item. */
export function ownerLine(o: Owner): string {
  return `On file: ${o.platform} is a portfolio company of ${o.sponsor}${o.as_of ? ` (as of ${o.as_of})` : ""}.`;
}

// deno-lint-ignore no-explicit-any
type Db = any;
/**
 * Loads the lookup. platform_owners (the desk's own entries, migration 20261214230000) is read
 * when it exists and skipped when it does not, so this works before the migration is applied.
 * Any failure returns what was loaded so far: a missing lookup must never stop the classifier.
 */
export async function loadPlatformIndex(supabase: Db): Promise<PlatformIndex> {
  const deals: TrackerRow[] = [], firms: FirmRow[] = [];
  let desk: DeskRow[] = [];
  try {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("deals").select("sponsor, target, platform, deal_type, announced_on, duplicate_of").order("id").range(from, from + 999);
      if (error) throw new Error(error.message);
      deals.push(...(data ?? []));
      if ((data ?? []).length < 1000) break;
    }
    for (let from = 0; ; from += 400) {
      const { data, error } = await supabase.from("pe_firm_sources").select("name, portfolio_names, portfolio_checked_at")
        .eq("watchlist", true).not("portfolio_names", "is", null).order("id").range(from, from + 399);
      if (error) throw new Error(error.message);
      firms.push(...(data ?? []));
      if ((data ?? []).length < 400) break;
    }
    const { data, error } = await supabase.from("platform_owners").select("platform, sponsor, as_of, active").limit(5000);
    if (!error) desk = data ?? [];
  } catch (e) {
    console.warn("platform lookup: partly loaded,", String(e));
  }
  return buildPlatformIndex(deals, firms, desk);
}
