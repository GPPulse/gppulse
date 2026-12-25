// The desk: the rules a second pair of eyes applies to a drafted issue. Pure functions, no I/O,
// so they are unit tested (see tests/desk_test.ts) and shared by the edit-desk function.
//
// The first writing pass only ever saw a press release and a tracker row, so it restated them.
// Four things fix that, and each has a rule here:
//   1. the reporting packet  → pickForReporting(), grounded()
//   2. the edit desk         → restates(), repeatedPatterns(), jargon(), tableRecital()
//   3. the tiered issue      → tierDeals()
//   4. the headline desk     → scoreSubject(), pickSubject()

import type { DealRow, RadarItem } from "./content.ts";

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------
const STOP = new Set(("a an and are as at be been but by for from had has have he her his in into is it its of on or our " +
  "she so than that the their them then there these they this to was we were which while who will with would its it's " +
  "also after before over under up out off about against between through during each per via not no nor only own same " +
  "too very can just now here inc llc co corp company").split(/\s+/));

/** Lowercase content words, lightly stemmed, so "acquires" and "acquired" count as one. */
export function contentWords(t: string): string[] {
  return t.toLowerCase().replace(/&amp;/g, "&").replace(/['’]s\b/g, "").replace(/[^a-z0-9.% ]+/g, " ").split(/\s+/)
    .map((w) => w.replace(/^\.+|\.+$/g, ""))
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);
}
const stem = (w: string) => {
  if (/\d/.test(w) || w.length < 5) return w;
  const cut = w.replace(/(ies|ings?|ed|es|s)$/, (m) => (w.length - m.length >= 3 ? (m === "ies" ? "y" : "") : m));
  return cut.length >= 4 ? cut.replace(/e$/, "") : cut;
};

const WORD_NUM: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12",
  first: "1", second: "2", third: "3", fourth: "4", fifth: "5", sixth: "6", seventh: "7", eighth: "8", ninth: "9", tenth: "10", eleventh: "11", twelfth: "12", twice: "2", double: "2", dozen: "12" };

/**
 * Every figure in a passage, normalized: "$1.2 billion" → "1200", "ninth" → "9", "4.3" → "4.3", "32" → "32".
 * Years and dates count too; a made-up founding year is still a made-up number.
 */
export function figures(t: string): string[] {
  const out: string[] = [];
  const s = t.toLowerCase().replace(/,(?=\d{3}\b)/g, "");
  for (const m of s.matchAll(/\$?\s?(\d+(?:\.\d+)?)\s?(billion|bn|million|mm|m\b|b\b|k\b|x\b|%|bps?\b)?/g)) {
    let n = Number(m[1]);
    const unit = m[2] ?? "";
    if (/^(billion|bn|b)$/.test(unit)) n = n * 1000;
    out.push(String(Number(n.toFixed(2))));
  }
  for (const w of s.split(/[^a-z]+/)) if (WORD_NUM[w]) out.push(WORD_NUM[w]);
  return out;
}

/** Figures in `copy` that appear nowhere in `material`. Small counts written as words are allowed ("two brothers"). */
export function ungrounded(copy: string, material: string): string[] {
  const have = new Set(figures(material));
  // "$1.2 billion" in the material also covers "1.2" in the copy, and the reverse.
  for (const f of [...have]) { const n = Number(f); if (n >= 1000) have.add(String(Number((n / 1000).toFixed(2)))); else have.add(String(Number((n * 1000).toFixed(2)))); }
  const digits = figures(copy.replace(/\b[a-z]+\b/gi, (w) => (WORD_NUM[w.toLowerCase()] ? " " : w)));
  return [...new Set(digits.filter((f) => !have.has(f)))];
}

// ---------------------------------------------------------------------------
// 2. Edit desk
// ---------------------------------------------------------------------------

/**
 * A take that only repeats what is already printed on the item (the blurb, the parties line,
 * the file block). Share of the take's content words found in the printed text.
 */
export function overlap(take: string, printed: string): number {
  const have = new Set(contentWords(printed));
  const w = contentWords(take);
  if (!w.length) return 1;
  return w.filter((x) => have.has(x)).length / w.length;
}
export const RESTATE_AT = 0.6;
export function restates(take: string, printed: string): boolean {
  return contentWords(take).length < 3 || overlap(take, printed) >= RESTATE_AT;
}

/** Sentence frame: names and figures blanked, so two takes built on one template look alike. */
function frame(t: string): string[] {
  return t
    .replace(/\b(?:[A-Z][\w&.'’-]*)(?:\s+(?:[A-Z][\w&.'’-]*|of|and|&))*\b/g, (m, off: number) => (off === 0 || /[.!?]\s+$/.test(t.slice(0, off)) ? m.split(/\s+/).length > 1 ? "X" : m : "X"))
    .toLowerCase().replace(/\$?\d[\d.,]*\s?(x|%|mm|bn|million|billion)?\b/g, " N ")
    .replace(/[^a-zN X]+/gi, " ").split(/\s+/).filter(Boolean)
    .map((w) => (WORD_NUM[w] ? "N" : w === "x" ? "X" : w));
}

/**
 * Phrases that recur across takes ("N closed deals in our archive, so…"). Returns each repeated
 * three-word frame with the indexes of the takes that use it. Three takes on one frame is a template.
 */
export function repeatedPatterns(takes: string[], min = 3): { phrase: string; at: number[] }[] {
  const seen = new Map<string, Set<number>>();
  takes.forEach((t, i) => {
    const f = frame(t ?? "");
    for (let j = 0; j + 3 <= f.length; j++) {
      const gram = f.slice(j, j + 3);
      const real = gram.filter((w) => w !== "X" && w !== "N" && !STOP.has(w));
      if (real.length < 2) continue;
      const k = gram.join(" ");
      seen.set(k, (seen.get(k) ?? new Set()).add(i));
    }
  });
  const hits = [...seen.entries()].filter(([, s]) => s.size >= min).map(([phrase, s]) => ({ phrase, at: [...s].sort((a, b) => a - b) }));
  // One template shows up as several overlapping grams; report it once per set of takes.
  const byTakes = new Map<string, { phrase: string; at: number[] }>();
  for (const h of hits) { const k = h.at.join(","); if (!byTakes.has(k)) byTakes.set(k, h); }
  return [...byTakes.values()];
}

/** How the issue is made, showing through the copy: tables, columns, files, counts of blanks. */
const PLUMBING = new RegExp("\\b(" + [
  "(sector[- ]pace|sponsor|seller|bank|pace|30[- ]day) (table|column|list|count)s?",
  "the (table|column|scoreboard)\\b",
  "file (shows|has|lists|says)",
  "(in|on) (our|the|its|their|[a-z0-9.&]+['’]s) (archive|file|database|dataset)\\b",
  "(on|among) (its|their) closed deals",
  "attributed (sellers?|deals?)",
  "(are|is|were|was) (unknown|blank|unattributed)\\b",
  "mostly blank",
  "by the weekly count",
  "we('ve| have)? (logged|tracked|counted)",
  "(first|second|third|fourth|fifth|\\d+(st|nd|rd|th)) tracked deal",
  "of them ours alone",
].join("|") + ")", "i");
export function jargon(t: string): string | null {
  return (t.match(PLUMBING) ?? [null])[0];
}

/** A paragraph that reads a table aloud: more figures than a reader can hold. */
export const MAX_FIGURES_PER_PARAGRAPH = 5;
export function tableRecital(paragraph: string): boolean {
  const s = paragraph.toLowerCase().replace(/,(?=\d{3}\b)/g, "");
  return (s.match(/\d+(\.\d+)?/g) ?? []).length > MAX_FIGURES_PER_PARAGRAPH;
}

export interface CopyItem { id: string; kind: "story" | "take" | "closing"; text: string; printed?: string }
export interface Finding { id: string; rule: "restates" | "template" | "plumbing" | "recital"; detail: string }

/** Everything the rules above find in an issue's prose. The editor gets this list; so does the log. */
export function findings(items: CopyItem[]): Finding[] {
  const out: Finding[] = [];
  const takes = items.filter((i) => i.kind === "take");
  for (const t of takes) if (restates(t.text, t.printed ?? "")) out.push({ id: t.id, rule: "restates", detail: "Says nothing the item above it does not already say." });
  for (const p of repeatedPatterns(takes.map((t) => t.text))) {
    // The first use stands; every later one is the template showing.
    for (const i of p.at.slice(1)) out.push({ id: takes[i].id, rule: "template", detail: `Same sentence frame as ${p.at.length - 1} other take${p.at.length > 2 ? "s" : ""} ("${p.phrase.replace(/\bN\b/g, "#").replace(/\bX\b/g, "[name]")}").` });
  }
  for (const i of items) {
    const j = jargon(i.text);
    if (j) out.push({ id: i.id, rule: "plumbing", detail: `Shows how the issue is made ("${j}"). Say what happened in the market.` });
    if (i.kind === "story" && tableRecital(i.text)) out.push({ id: i.id, rule: "recital", detail: `More than ${MAX_FIGURES_PER_PARAGRAPH} figures in one paragraph. Keep the one or two that carry the point.` });
  }
  return out;
}

/**
 * An editor may cut and tighten. It may not report: a rewrite that brings in a figure or a name
 * the original did not have is refused and the original is judged on its own.
 */
export function editAllowed(original: string, edited: string, material = ""): boolean {
  if (!edited.trim()) return false;
  if (contentWords(edited).length > contentWords(original).length * 1.15 + 2) return false;
  if (ungrounded(edited, `${original} ${material}`).length) return false;
  const names = (t: string) => new Set((t.match(/\b[A-Z][\w&'’-]{2,}\b/g) ?? []).map((w) => w.toLowerCase().replace(/['’]s$/, "")));
  const had = names(`${original} ${material}`);
  // The first word of a sentence is capitalized whatever it is, so it proves nothing.
  const body = edited.split(/(?<=[.!?])\s+/).map((s) => s.replace(/^\S+\s*/, "")).join(" ");
  return [...names(body)].every((n) => had.has(n));
}

// ---------------------------------------------------------------------------
// 1. Reporting packet
// ---------------------------------------------------------------------------
export interface Candidate {
  /** "d:sponsor|target" for a tracker deal, "r:headline" for a below-the-radar item. */
  key: string;
  /** One line naming the deal, as a reporter would say it to a researcher. */
  label: string;
  summary: string | null;
  source_url: string | null;
  sponsor: string | null;
  /** The company being bought, when the item names it. Used to tell whether a page is about this deal. */
  target?: string | null;
  /** What is already printed on the item. A take has to add to this. */
  printed: string;
  score: number;
}

export const dealKey = (d: { sponsor: string; target: string }) => `d:${d.sponsor}|${d.target}`.toLowerCase();
export const radarKey = (r: { headline: string }) => `r:${r.headline}`.toLowerCase();

/** Everything a reader already sees on a tracker deal: names, chips, blurb, parties, file. */
export function printedOnDeal(d: DealRow): string {
  return [d.sponsor, d.target, d.platform, d.deal_type, d.sector, d.hq_state, d.seller_type ? `${d.seller_type} seller founder-owned carve-out` : "", d.summary, d.advisors, d.lender,
    d.enterprise_value_millions ? `EV ${d.enterprise_value_millions}` : "", d.ebitda_millions ? `EBITDA ${d.ebitda_millions}` : "", d.ev_ebitda_multiple ? `${d.ev_ebitda_multiple}x` : "",
    ...(d.file ?? [])].filter(Boolean).join(". ");
}
export const printedOnRadar = (r: RadarItem) => [r.headline, r.body, ...(r.file ?? [])].filter(Boolean).join(". ");

/** Which deals are worth a reporter's hour. The rest run as written. Lender loans and unconfirmed signals never qualify. */
export function pickForReporting(deals: DealRow[], radar: RadarItem[], n: number): Candidate[] {
  const score = (d: DealRow) =>
    (d.first_seen ? 3 : 0) +
    (d.ev_ebitda_multiple || d.enterprise_value_millions || d.ebitda_millions ? 3 : 0) +
    (["platform", "carve-out", "exit", "recap"].includes(d.deal_type) ? 2 : 0) +
    (d.seller_type === "founder" || d.seller_type === "corporate" ? 1 : 0) +
    (d.advisors ? 1 : 0) + (d.lender ? 1 : 0) + Math.min(2, (d.file ?? []).length) +
    // The first pass's pick for most instructive deal, and a summary that already carries a figure.
    (d.featured ? 3 : 0) + (/\$\s?\d|\d[\d,]* (employees|locations|stores|sites|branches)/i.test(d.summary ?? "") ? 1 : 0) + Math.min(1, (d.summary?.length ?? 0) / 160);
  const fromDeals: Candidate[] = deals.map((d) => ({
    key: dealKey(d), sponsor: d.sponsor, target: d.target, summary: d.summary, source_url: d.source_url, printed: printedOnDeal(d), score: score(d),
    // Who is on which side is in the summary; on exits the tracker's "sponsor" is sometimes the seller.
    label: d.deal_type === "add-on" && d.platform ? `${d.platform} (${d.sponsor}) / ${d.target}` : `${d.sponsor} / ${d.target}`,
  }));
  const fromRadar: Candidate[] = radar
    .filter((r) => r.confirmed && r.found_via !== "SEC filing")
    .map((r) => ({
      key: radarKey(r), sponsor: r.deal?.sponsor ?? null, target: r.deal?.target ?? null, summary: r.body, source_url: r.source_url, printed: printedOnRadar(r), label: r.headline,
      // Ours alone is the best material in the issue.
      score: 5 + Math.min(2, (r.file ?? []).length) + Math.min(1, (r.body?.length ?? 0) / 160),
    }));
  return [...fromRadar, ...fromDeals].sort((a, b) => b.score - a.score).slice(0, n);
}

// ---------------------------------------------------------------------------
// 3. Tiered issue
// ---------------------------------------------------------------------------
/**
 * One story, a handful of deals with something to say, and the rest in a line each.
 * A deal runs in full when it is the lead or carries a take; `maxFull` caps the takes.
 * Short lists are left alone: five deals do not need a briefs column.
 */
export function tierDeals<T extends DealRow>(deals: T[], maxFull: number, minForBriefs = 6): T[] {
  if (deals.length < minForBriefs) return deals.map((d) => ({ ...d, tier: "full" as const }));
  let takes = 0;
  const tiered: T[] = deals.map((d) => {
    if (d.featured) return { ...d, tier: "full" as const };
    if (d.editor_take && takes < maxFull) { takes++; return { ...d, tier: "full" as const }; }
    return { ...d, tier: "brief" as const, editor_take: null };
  });
  // Full items first, in the order they had; briefs keep theirs.
  return [...tiered.filter((d) => d.tier === "full"), ...tiered.filter((d) => d.tier === "brief")];
}

// ---------------------------------------------------------------------------
// 4. Headline desk
// ---------------------------------------------------------------------------
export type SubjectType = "deal" | "scoop" | "pattern" | "count" | "people" | "fund";
export interface SubjectCandidate { subject: string; preheader?: string; type?: SubjectType }
export interface SubjectContext {
  /** Sponsors, targets and platforms in today's issue. A good subject names one. */
  names: string[];
  /** The last few subject lines sent, newest first, with their types where known. */
  recent?: { subject: string; type?: string | null }[];
  /** Names a subject may not be built on (lenders, BDCs, deals not confirmed). */
  barred?: string[];
}
export interface ScoredSubject extends SubjectCandidate { type: SubjectType; score: number; notes: string[]; rejected: boolean }

const VERBS = /\b(buys?|bought|sells?|sold|adds?|added|acquires?|acquired|exits?|exited|backs?|backed|takes?|took|lands?|landed|carves?|carved|rolls?|rolled|closes?|closed|picks? up|picked up|doubles?|doubled|bets?|pays?|paid|cashes? out|hands?|handed|merges?|merged|recaps?|raises?|raised|builds?|built|enters?|entered|keeps?|kept|goes|went|gets?|got|wins?|won|loses?|lost|hires?|hired|names?|named|joins?|joined|moves?|moved|stacks?|stacked)\b/i;
const MARKETS = /\b(s&p|nasdaq|dow|djia|russell|10[- ]?year|treasur(y|ies)|sofr|yields?|stocks?|equities|the fed)\b/i;
const TELLS = /\b(landscape|robust|poised|synerg(y|ies)|ecosystem|transformative|game-?changer|delve|testament|underscores?|showcases?|bolsters?|signals?|amid|quietly|heats? up|in focus|spotlight|what to know|here'?s|deep dive|unpacking|roundup|recap of|this week in)\b/i;
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "Garnett Station Partners" → "garnett station": how a headline writer would shorten it. */
const shortName = (n: string) => n.replace(/\s*\(.*?\)\s*/g, " ").replace(/,?\s+(capital|partners|equity|industries|group|management|holdings|investments?|advisors|company|co|inc|llc|lp|corp|private equity)\.?(\s+(capital|partners|equity|group|management|llc|inc|lp))*\s*$/i, "").trim();

export function subjectType(s: string, names: string[]): SubjectType {
  if (/^\s*\d+\b/.test(s) || /\b\d+ (deals?|add-ons?|closings?|platforms?|exits?)\b/i.test(s)) return "count";
  if (/\b(promot|hires?|named|joins?|partner class|new md|new partners?)\b/i.test(s)) return "people";
  if (/\bfund (i|v|x|\d)|final close|first close|raises? \$|closes? (its|on) \$/i.test(s)) return "fund";
  return names.some((n) => new RegExp(`\\b${esc(shortName(n))}`, "i").test(s)) ? "deal" : "pattern";
}

/** Score one subject line. Rejected lines never run, whatever their score. */
export function scoreSubject(c: SubjectCandidate, ctx: SubjectContext): ScoredSubject {
  const s = c.subject.trim().replace(/\s+/g, " ");
  const notes: string[] = [];
  let score = 0, rejected = false;
  const reject = (why: string) => { rejected = true; notes.push(`rejected: ${why}`); };
  const add = (n: number, why: string) => { score += n; notes.push(`${n > 0 ? "+" : ""}${n} ${why}`); };

  if (!s) reject("empty");
  if (s.length > 90) reject(`${s.length} characters`);
  if (MARKETS.test(s)) reject("leads with public markets or rates");
  if (/[?!]/.test(s)) reject("question or exclamation");
  if (/—|\s–\s|\s--\s/.test(s)) reject("dash as punctuation");
  if (TELLS.test(s)) reject(`stock phrase "${(s.match(TELLS) ?? [""])[0]}"`);
  const bar = (ctx.barred ?? []).find((b) => b.length >= 4 && new RegExp(`\\b${esc(b)}\\b`, "i").test(s));
  if (bar) reject(`built on ${bar}`);

  const named = ctx.names.filter((n) => { const k = shortName(n); return k.length >= 3 && new RegExp(`\\b${esc(k)}`, "i").test(s); });
  if (named.length) add(3, "names a company or sponsor"); else add(-2, "names no one");
  if (named.length >= 2) add(1, "buyer and target");
  if (VERBS.test(s)) add(2, "has a verb"); else add(-1, "no verb: a label, not a headline");
  if (/^\s*\d+\b/.test(s)) add(-3, "opens on a count");
  else if (/\b\d+ (deals?|tracked)\b/i.test(s)) add(-2, "a tally of deals");
  if (/\b(this week|today|this morning|week in review)\b/i.test(s)) add(-1, "dates itself");
  if (/,.*\band\b.*\b(and|while)\b|;/.test(s) || (s.match(/,/g) ?? []).length >= 2) add(-2, "two stories in one line");
  if (/:/.test(s)) add(-1, "colon before a reveal");
  if (s.length >= 28 && s.length <= 62) add(1, "reads whole in an inbox"); else if (s.length > 72) add(-1, "will be cut off on a phone");
  if (/\b(ninth|tenth|\d+(st|nd|rd|th)|first|only|last|biggest|smallest|\$\d)/i.test(s)) add(1, "carries a specific");

  const type = subjectType(s, ctx.names);
  const recent = ctx.recent ?? [];
  const first = (t: string) => (t.trim().split(/\s+/)[0] ?? "").toLowerCase();
  if (recent.slice(0, 3).some((r) => first(r.subject) === first(s))) add(-2, "opens like a recent subject");
  const recentTypes = recent.slice(0, 2).map((r) => r.type ?? subjectType(r.subject, ctx.names));
  if (recentTypes.length === 2 && recentTypes.every((t) => t === type)) add(-1, `third ${type} subject running`);
  return { subject: s, preheader: c.preheader, type, score, notes, rejected };
}

/** A subject below this is not an improvement on anything: it names no one or says nothing happened. */
export const MIN_SUBJECT_SCORE = 3;

/** Best candidate that passes, or null when none does (the drafted subject then stands). */
export function pickSubject(candidates: SubjectCandidate[], ctx: SubjectContext): { chosen: ScoredSubject | null; scored: ScoredSubject[] } {
  const seen = new Set<string>();
  const scored = candidates
    .filter((c) => c?.subject && !seen.has(c.subject.toLowerCase().trim()) && Boolean(seen.add(c.subject.toLowerCase().trim())))
    .map((c) => scoreSubject(c, ctx))
    .sort((a, b) => Number(a.rejected) - Number(b.rejected) || b.score - a.score);
  const chosen = scored.find((s) => !s.rejected && s.score >= MIN_SUBJECT_SCORE) ?? null;
  return { chosen, scored };
}
