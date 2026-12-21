// The four stages of the writers' desk. See index.ts for what each does and when it runs.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { aiConfigured, chat, HOUSE_STYLE, parseJSON, research, type ResearchFact } from "../_shared/ai.ts";
import type { DealRow, NewsletterContentV2, RadarItem } from "../_shared/content.ts";
import {
  type Candidate, type CopyItem, dealKey, editAllowed, findings, jargon, MIN_SUBJECT_SCORE, pickForReporting, pickSubject, printedOnDeal, printedOnRadar,
  radarKey, restates, type SubjectCandidate, tierDeals, ungrounded,
} from "../_shared/desk.ts";
import { sponsorStem } from "../_shared/intel.ts";
import { lintIssue, tidy } from "../_shared/lint.ts";

// The model calls, held on one object so a test can stand in for them.
export const ai = { chat, research, configured: aiConfigured };

export type Stage = "report" | "write" | "edit" | "headline";
export const STAGES: Stage[] = ["report", "write", "edit", "headline"];
export type RadarTake = RadarItem & { take?: string };
export interface Packet { key: string; label: string; printed: string; page: string | null; facts: ResearchFact[]; history: string[] }
interface Note { stage: Stage; at: string; what: string }
export interface DeskRow { newsletter_id: string; before: unknown; packets: Packet[]; notes: Note[]; headline: unknown; stages: Record<string, string> }
export interface Issue { id: string; subject: string; preheader: string | null; issue_number: number; edition: string | null; content: NewsletterContentV2 }

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
// One stage is one invocation, and an invocation that runs long is killed with nothing saved.
// Every model call is given what is left of this budget and no more.
const STAGE_BUDGET_MS = 120_000;
let stageStarted = Date.now();
/** Called at the top of every invocation: the budget runs from here. */
export const startStage = () => { stageStarted = Date.now(); };
const timeLeft = () => STAGE_BUDGET_MS - (Date.now() - stageStarted);
function within<T>(ms: number, p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_r, reject) => setTimeout(() => reject(new Error("out of time")), Math.max(1_000, ms)))]);
}
const sentences = (t: string) => t.split(/(?<=[.!?])\s+/).filter((s) => s.trim());

// ---------------------------------------------------------------------------
// Stage 1: report
// ---------------------------------------------------------------------------
const NOT_A_SOURCE = /(^|\.)(news\.google\.com|bing\.com|google\.com|linkedin\.com|twitter\.com|x\.com|facebook\.com)$/i;

/** The announcement itself, as text. The first pass only ever saw its headline and a one-line summary. */
const AGENTS = [
  "Mozilla/5.0 (compatible; TheGPPulse/2.0; +https://thegppulse.com)",
  // Wire services and firm sites often refuse anything that names itself a bot; issue No. 29's desk read no page at all.
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
];
async function fetchPage(url: string | null): Promise<string | null> {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try { if (NOT_A_SOURCE.test(new URL(url).hostname)) return null; } catch { return null; }
  for (const agent of AGENTS) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": agent, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(8_000), redirect: "follow" });
      if (!r.ok || !(r.headers.get("content-type") ?? "").includes("html")) continue;
      const html = (await r.text()).slice(0, 600_000);
      const main = html.match(/<(article|main)\b[\s\S]*?<\/\1>/i)?.[0] ?? html;
      const text = main
        .replace(/<(script|style|noscript|svg|nav|footer|header|form|aside)\b[\s\S]*?<\/\1>/gi, " ")
        .replace(/<\/(p|div|li|h\d|br|tr)>/gi, "\n").replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;|&lsquo;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/&[a-z#0-9]+;/gi, " ")
        .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
      if (text.length >= 400) return text.slice(0, 5000);
    } catch { /* try the next one */ }
  }
  return null;
}

const RESEARCH_SYSTEM = `You are the researcher on a private equity trade letter's deal desk. A reporter hands you a deal; you find what the announcement leaves out. Report only what a source states. No analysis, no adjectives, no estimates, nothing from memory. If a source does not say it, you do not say it.`;

async function buildPacket(supabase: SupabaseClient, c: Candidate, withSearch: boolean): Promise<Packet> {
  const ask = `THE DEAL: ${c.label}
${c.summary ?? ""}

Find, in this order:
1. The buyer's current fund: its name, size and the year it closed. How long the buyer has owned the platform, if this is an add-on.
2. The buyer's other holdings, now or before, in this same trade, with the year of each.
3. The target: year founded, who owned it, headcount, locations, and revenue only if a source states it.
4. Other private-equity-backed companies buying in this same trade in the last two years, with their sponsors.
5. The price or multiple, only if a source states one.

Write up to 10 facts, one sentence per line. Each sentence names its subject in full and stands on its own. Leave out anything you could not source. If you find nothing, write NONE.`;
  const stem = c.sponsor ? sponsorStem(c.sponsor.split(/[;,/]/)[0]) : null;
  const [page, facts, hist] = await Promise.all([
    fetchPage(c.source_url),
    withSearch ? ai.research(RESEARCH_SYSTEM, ask, { maxSearches: 3, timeoutMs: Math.min(85_000, timeLeft() - 15_000) }) : Promise.resolve([] as ResearchFact[]),
    stem
      ? supabase.from("deals").select("target, platform, deal_type, sector, announced_on, summary").eq("hidden", false).ilike("sponsor", `%${stem.replace(/[%_]/g, "")}%`).order("announced_on", { ascending: false }).limit(8)
      : Promise.resolve({ data: [] }),
  ]);
  type H = { target: string; platform: string | null; deal_type: string; sector: string | null; announced_on: string; summary: string | null };
  const history = ((hist.data ?? []) as H[])
    .filter((h) => !c.key.includes(h.target.toLowerCase()))
    .map((h) => `${h.announced_on}: ${h.deal_type}${h.platform ? ` for ${h.platform}` : ""}, ${h.target}${h.sector ? ` (${h.sector})` : ""}. ${h.summary ?? ""}`.trim());
  return { key: c.key, label: c.label, printed: c.printed, page, facts, history };
}

export async function stageReport(supabase: SupabaseClient, issue: Issue, _desk: DeskRow, notes: string[]) {
  const c = issue.content;
  const picks = pickForReporting(c.deal_tracker ?? [], c.below_radar ?? [], c.edition === "weekly" ? 5 : 4);
  if (!picks.length) { notes.push("No deals to report on."); return { packets: [] as Packet[] }; }
  const withSearch = ai.configured() && (Deno.env.get("DESK_WEB_RESEARCH") ?? "on").toLowerCase() !== "off";
  const packets = await Promise.all(picks.map((p) => buildPacket(supabase, p, withSearch)));
  for (const p of packets) notes.push(`${p.label}: ${p.page ? "source page read" : "no source page"}, ${p.facts.length} cited fact${p.facts.length === 1 ? "" : "s"}, ${p.history.length} earlier deal${p.history.length === 1 ? "" : "s"} by the sponsor.`);
  return { packets };
}

// ---------------------------------------------------------------------------
// Stage 2: write
// ---------------------------------------------------------------------------
const packetText = (p: Packet) => [
  `### ${p.key}\nDEAL: ${p.label}`,
  `ALREADY PRINTED ON THE ITEM (do not repeat it): ${p.printed}`,
  p.page ? `THE ANNOUNCEMENT, IN FULL:\n${p.page}` : "",
  p.facts.length ? `REPORTING (each line is sourced):\n${p.facts.map((f) => `- ${f.text}`).join("\n")}` : "",
  p.history.length ? `THE SPONSOR'S EARLIER DEALS, NEWEST FIRST:\n${p.history.map((h) => `- ${h}`).join("\n")}` : "",
].filter(Boolean).join("\n");
/** Everything a line about this deal may draw a figure from. */
const packetMaterial = (p: Packet) => [p.label, p.printed, p.page ?? "", ...p.facts.map((f) => f.text), ...p.history].join(" ");
const hasReporting = (p: Packet) => Boolean(p.page) || p.facts.length > 0 || p.history.length > 0;
/** Read at the source tonight: the announcement itself, or facts a search cited. Our own tracker history alone is not that. */
export const readAtSource = (p: Packet) => Boolean(p.page) || p.facts.length > 0;

function weekContext(c: NewsletterContentV2): string {
  const sb = c.scoreboard;
  if (!sb) return "";
  return [
    sb.sectors?.length ? `Deals by sector, this week against the prior four-week average: ${sb.sectors.map((s) => `${s.sector} ${s.this_week} vs ${s.weekly_avg}`).join(", ")}` : "",
    sb.platforms?.length ? `Platforms with the most add-ons, last 30 days: ${sb.platforms.map((p) => `${p.platform} (${p.sponsor}) ${p.n}`).join(", ")}` : "",
    sb.sponsors?.length ? `Busiest sponsors, last 30 days: ${sb.sponsors.map((s) => `${s.sponsor} ${s.n}`).join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

interface Written { lead_key: string; headline: string; paragraphs: string[]; takes: { key: string; take: string }[] }

export async function stageWrite(_supabase: SupabaseClient, issue: Issue, desk: DeskRow, notes: string[]) {
  const c = issue.content;
  const packets = (desk.packets ?? []).filter(hasReporting);
  if (!packets.length) { notes.push("No reporting to write from; the first draft stands."); return {}; }
  if (!ai.configured()) { notes.push("No model configured; the first draft stands."); return {}; }
  const weekly = c.edition === "weekly";
  const context = weekly ? weekContext(c) : "";
  // Short on purpose: readers take the Lede on a phone before 7am.
  const [lo, hi] = weekly ? [90, 150] : [45, 80];

  const system = `${HOUSE_STYLE}

You are the lead writer on The GP Pulse. The desk's researcher has reported out today's best deals. Each packet below holds the announcement in full, sourced reporting, and the sponsor's earlier deals. Your job is the story at the top of the issue and a take on each reported deal.

THE STORY
- One story, ${lo} to ${hi} words, in ${weekly ? "1 or 2 paragraphs" : "one paragraph (a second only if it is a single sentence)"}. The first sentence says who bought what from whom and, when the packet has it, the price or multiple. It is about ONE deal: the one whose packet gives you the most to say. It must be a deal whose packet holds THE ANNOUNCEMENT or REPORTING; a packet with only the sponsor's earlier deals can carry a take, never the story.
- Say where the target is based, city and state, when its packet states it. Tell it the way a beat reporter would, briefly: who bought what and from whom, the one thing the announcement left out, and what it means for someone doing deals this size.${weekly ? "\n- This is the Friday issue. You may spend one paragraph, and no more than three figures, on how the week went, using THE WEEK below. The story is still about a deal." : ""}
- Open on the deal, with the company doing something. Not on a count, a sector, the week, or the market.
- Every paragraph carries at least one fact from the packet that is not in ALREADY PRINTED. Founding year, who is selling and why, what else the buyer owns in the trade, who else is rolling it up, how the fund's size or age bears on the deal.
- At most ${5} figures in any paragraph. Never a list of sectors with their counts.
- End on a view, tagged ("Our read:", "High conviction:", "Low conviction:", "Watch:"), that follows from the reporting. If the reporting does not support a view, end on the last fact.
- The headline: 5 to 9 words, a claim about this deal, with a verb. When the packet has the price, the headline carries it.

THE TAKES
- One per reported deal, other than the story's deal. A take is one to three sentences that tell the reader something the item does not already say, drawn from that deal's packet.
- If a packet gives you nothing beyond ALREADY PRINTED, return no take for it. Most days at least one deal gets none.
- No two takes built the same way. Never "X has N deals, so this is familiar ground."

FACTS
- Use only what the packets state. Every figure, year, name and place in your copy must appear in the packet for that deal${weekly ? " or in THE WEEK" : ""}. Do not estimate, round into a new number, or supply anything from memory.
- Never say where a fact came from. No "according to", no site, filing, release or source. Never mention the packet, the tracker, a file or a table.

OUTPUT: JSON only.
{"lead_key": "<the ### key of the story's deal>", "headline": "", "paragraphs": ["", ""], "takes": [{"key": "<### key>", "take": ""}]}`;

  const user = `${packets.map(packetText).join("\n\n")}${context ? `\n\nTHE WEEK:\n${context}` : ""}`;
  const material = new Map(packets.map((p) => [p.key, packetMaterial(p)]));
  const everything = `${[...material.values()].join(" ")} ${context}`;
  // The story runs only on a deal read at the source tonight. Issue No. 30's Lede rested on tracker fields alone.
  const sourced = new Set(packets.filter(readAtSource).map((p) => p.key));

  const attempt = async (feedback?: string): Promise<Written | null> => {
    const ms = Math.min(75_000, timeLeft() - 8_000);
    const text = await within(ms, ai.chat("", system, feedback ? `${user}\n\nYOUR FIRST DRAFT WAS SENT BACK:\n${feedback}` : user, { tier: "editorial", maxTokens: 2600, timeoutMs: ms }));
    const out = parseJSON<Written>(text);
    return out?.paragraphs?.length && out.headline ? out : null;
  };
  const problems = (w: Written): string[] => {
    const p: string[] = [];
    const lead = material.get(w.lead_key);
    if (!lead) p.push(`lead_key "${w.lead_key}" is not one of the packet keys.`);
    else if (!sourced.has(w.lead_key)) p.push(`The packet for "${w.lead_key}" holds no announcement and no reporting. Write the story on a deal that has one${sourced.size ? `: ${[...sourced].join(" or ")}` : ""}.`);
    const story = w.paragraphs.join(" ");
    const bad = ungrounded(`${w.headline} ${story}`, everything);
    if (bad.length) p.push(`These figures are not in the packets: ${bad.join(", ")}. Remove them or use the packets' figures.`);
    const n = words(story);
    if (n < lo * 0.7) p.push(`The story is ${n} words; it needs ${lo} to ${hi}.`);
    if (n > hi * 1.25) p.push(`The story is ${n} words; cut it to ${hi}.`);
    const j = jargon(story);
    if (j) p.push(`"${j}" shows the bookkeeping. Say what happened in the market.`);
    return p;
  };

  let w: Written | null = null;
  try {
    w = await attempt();
    let issues = w ? problems(w) : ["No usable draft came back."];
    // One rewrite, and only when there is time for it.
    if (issues.length && timeLeft() > 50_000) {
      notes.push(`First story draft sent back: ${issues.join(" ")}`);
      const second = await attempt(issues.map((i) => `- ${i}`).join("\n")).catch(() => null);
      const again = second ? problems(second) : ["No usable draft came back."];
      if (second && again.length < issues.length) { w = second; issues = again; }
    }
    // A figure nobody reported does not run. The sentences that carry one are taken out; if what
    // is left is not a story, or the headline itself carries one, the first draft's Lede stands.
    // A story that is only a little short or long runs as it is.
    if (w && material.has(w.lead_key) && ungrounded(w.paragraphs.join(" "), everything).length) {
      const kept = w.paragraphs.map((p) => sentences(p).filter((s) => !ungrounded(s, everything).length).join(" ")).filter(Boolean);
      notes.push(`Took out ${sentences(w.paragraphs.join(" ")).length - sentences(kept.join(" ")).length} sentence(s) carrying figures that were not in the reporting.`);
      w = { ...w, paragraphs: kept };
    }
    if (w && material.has(w.lead_key) && !sourced.has(w.lead_key)) {
      notes.push(`UNVERIFIED LEDE: the story was written on ${w.lead_key}, which was not read at the source; it does not run.`);
      w = { ...w, paragraphs: [] };
    }
    if (!w || !material.has(w.lead_key) || !w.paragraphs.length || ungrounded(w.headline, everything).length || words(w.paragraphs.join(" ")) < lo * 0.6) {
      notes.push("The story could not be grounded in the reporting; the first draft's Lede stands.");
      w = w ? { ...w, paragraphs: [] } : null;
    }
  } catch (e) {
    notes.push(`Writing pass failed (${String(e).slice(0, 120)}); the first draft stands.`);
    return {};
  }
  if (!w) return {};

  const deals = (c.deal_tracker ?? []).map((d) => ({ ...d }));
  const radar = (c.below_radar ?? []).map((r) => ({ ...r })) as RadarTake[];
  const next: NewsletterContentV2 = { ...c, deal_tracker: deals, below_radar: radar };

  if (w.paragraphs.length) {
    next.editors_note = { ...(c.editors_note ?? {}), headline: tidy(w.headline), paragraphs: w.paragraphs.map((p) => tidy(p)) };
    const leadDeal = deals.find((d) => dealKey(d) === w!.lead_key);
    if (leadDeal) { for (const d of deals) d.featured = d === leadDeal; leadDeal.editor_take = null; }
    const leadRadar = radar.find((r) => radarKey(r) === w!.lead_key);
    if (leadRadar) delete leadRadar.take;
    notes.push(`New Lede: "${next.editors_note.headline}" (${words(w.paragraphs.join(" "))} words) on ${packets.find((p) => p.key === w!.lead_key)?.label ?? w.lead_key}.`);
  }

  // Reported deals get the reported take or none. The first pass's take on them was written blind.
  const takeFor = new Map((w.takes ?? []).filter((t) => t?.key && t.take).map((t) => [t.key, tidy(t.take)]));
  for (const p of packets) {
    if (p.key === w.lead_key && w.paragraphs.length) continue;
    const take = takeFor.get(p.key);
    const mat = material.get(p.key)!;
    const why = !take ? "nothing to add"
      : ungrounded(take, `${mat} ${context}`).length ? `figure not in the reporting (${ungrounded(take, `${mat} ${context}`).join(", ")})`
      : restates(take, p.printed) ? "repeats the item"
      : jargon(take) ? "shows the bookkeeping" : null;
    const d = deals.find((x) => dealKey(x) === p.key);
    const r = radar.find((x) => radarKey(x) === p.key);
    if (d) d.editor_take = why ? null : take!;
    if (r) { if (why) delete r.take; else r.take = take!; }
    notes.push(why ? `No take on ${p.label}: ${why}.` : `Take on ${p.label} written from the reporting.`);
  }
  return { content: next };
}

// ---------------------------------------------------------------------------
// Stage 3: edit
// ---------------------------------------------------------------------------
export async function stageEdit(_supabase: SupabaseClient, issue: Issue, _desk: DeskRow, notes: string[]) {
  const c = issue.content;
  const deals = (c.deal_tracker ?? []).map((d) => ({ ...d }));
  const radar = (c.below_radar ?? []).map((r) => ({ ...r })) as RadarTake[];
  const heads = (c.top_headlines ?? []).map((a) => ({ ...a }));
  const pulse = (c.market_pulse ?? []).map((a) => ({ ...a }));
  let story = [...(c.editors_note?.paragraphs ?? [])];

  // Every piece of prose in the issue, with what is already printed beside it.
  const collect = (): CopyItem[] => [
    ...story.map((t, i) => ({ id: `s${i}`, kind: "story" as const, text: t })),
    ...deals.flatMap((d, i) => d.editor_take ? [{ id: `d${i}`, kind: "take" as const, text: d.editor_take, printed: printedOnDeal(d) }] : []),
    ...radar.flatMap((r, i) => r.take ? [{ id: `r${i}`, kind: "take" as const, text: r.take, printed: printedOnRadar(r) }] : []),
    ...heads.flatMap((a, i) => a.why_it_matters ? [{ id: `h${i}`, kind: "take" as const, text: a.why_it_matters, printed: `${a.title}. ${a.summary ?? ""}` }] : []),
    ...pulse.flatMap((a, i) => a.why_it_matters ? [{ id: `p${i}`, kind: "take" as const, text: a.why_it_matters, printed: `${a.title}. ${a.summary ?? ""}` }] : []),
  ];
  const set = (id: string, text: string | null) => {
    const i = Number(id.slice(1));
    if (id[0] === "s") { if (text) story[i] = text; else story[i] = ""; }
    if (id[0] === "d" && deals[i]) deals[i].editor_take = text;
    if (id[0] === "r" && radar[i]) { if (text) radar[i].take = text; else delete radar[i].take; }
    if (id[0] === "h" && heads[i]) { if (text) heads[i].why_it_matters = text; else delete heads[i].why_it_matters; }
    if (id[0] === "p" && pulse[i]) { if (text) pulse[i].why_it_matters = text; else delete pulse[i].why_it_matters; }
  };

  const items = collect();
  const found = findings(items);
  let cuts = 0, trims = 0;

  // The editor: a model with one job. It sees the copy and what the rules already found.
  if (ai.configured() && items.length) {
    const system = `You are the copy chief on The GP Pulse, a private equity deal letter read by people who have done thirty deals. The writers are finished. Your only job is cutting. You add nothing.

For each numbered item decide: keep, cut, or tighten.

CUT a take when:
- it says only what PRINTED beside it already says, in other words;
- it would fit any deal ("familiar ground", "fits the strategy", "a sponsor that has done this repeatedly", "the interesting part");
- it is built on the same sentence as another take. Keep the best one, cut the rest;
- it counts the desk's own records ("N closed deals in our archive") in place of saying something about the deal.
TIGHTEN (story paragraphs and takes worth keeping) by removing:
- sentences that show bookkeeping: tables, columns, files, archives, "we logged", "we tracked", how many were "unknown" or "attributed";
- a figure that disagrees with another figure for the same thing elsewhere in the copy. Remove the sentence that carries it;
- a run of figures read out like a table. Keep the one or two that carry the point;
- throat-clearing, a closing sentence that sums up the paragraph, hedges stacked on a view.
Never cut a whole story paragraph unless it is nothing but a table read aloud.

YOU MAY NOT add a fact, a name, a figure or a new claim, and a tightened item is never longer than the original. Your tightened text must be made of the writer's own words and facts.

RULES ALREADY BROKEN (from the desk's checks; fix every one):
${found.length ? found.map((f) => `- [${f.id}] ${f.detail}`).join("\n") : "- none flagged"}

OUTPUT: JSON only, one entry per item you change. Leave out items you keep as they are.
[{"id": "d3", "action": "cut"}, {"id": "s0", "action": "tighten", "text": "..."}]`;
      const user = items.map((i) => `[${i.id}] ${i.kind.toUpperCase()}: ${i.text}${i.printed ? `\n    PRINTED: ${i.printed}` : ""}`).join("\n\n");
    try {
      const ms = Math.min(90_000, timeLeft() - 10_000);
      const out = parseJSON<{ id: string; action: string; text?: string }[]>(await within(ms, ai.chat("", system, user, { tier: "editorial", maxTokens: 3000, timeoutMs: ms }))) ?? [];
      const byId = new Map(items.map((i) => [i.id, i]));
      const storyText = story.join(" ");
      for (const e of Array.isArray(out) ? out : []) {
        const it = byId.get(e?.id);
        if (!it) continue;
        if (e.action === "cut") {
          // The story keeps at least one paragraph of substance whatever the editor says.
          if (it.kind === "story" && words(story.filter((_p, i) => `s${i}` !== it.id).join(" ")) < 35) { notes.push(`Editor wanted ${it.id} cut; kept, the story would be too thin.`); continue; }
          set(it.id, null); cuts++; notes.push(`Cut ${it.id}: "${it.text.slice(0, 110)}"`);
        } else if (e.action === "tighten" && e.text) {
          const t = tidy(e.text);
          if (t === it.text) continue;
          if (editAllowed(it.text, t, `${it.printed ?? ""} ${it.kind === "story" ? storyText : ""}`)) { set(it.id, t); trims++; notes.push(`Tightened ${it.id}: ${words(it.text)} → ${words(t)} words.`); }
          else notes.push(`Refused an edit to ${it.id}: it added a name or a figure the writer did not have.`);
        }
      }
    } catch (e) { notes.push(`Editor pass failed (${String(e).slice(0, 120)}); the fixed rules still run.`); }
  }
  story = story.filter(Boolean);

  // The rules that do not depend on a model's judgment, applied to whatever is left.
  for (let round = 0; round < 2; round++) {
    const left = findings(collect());
    if (!left.length) break;
    for (const f of left) {
      const it = collect().find((i) => i.id === f.id);
      if (!it) continue;
      if (it.kind === "take" && f.rule !== "recital") { set(it.id, null); cuts++; notes.push(`Cut ${it.id} (${f.rule}): "${it.text.slice(0, 110)}"`); }
      else if (it.kind === "story" && f.rule === "plumbing") {
        const kept = sentences(it.text).filter((s) => !jargon(s));
        if (kept.length && words(kept.join(" ")) >= 12) { set(it.id, kept.join(" ")); trims++; notes.push(`Dropped a bookkeeping sentence from ${it.id}.`); }
      }
    }
    story = story.filter(Boolean);
  }
  const still = findings(collect());
  if (still.length) notes.push(`Left for the editor: ${still.map((f) => `${f.id} ${f.rule}`).join(", ")}.`);

  // Tier the tracker: the lead and the deals with something to say run in full, the rest in a line each.
  const tiered = tierDeals(deals, c.edition === "weekly" ? 6 : 4);
  const briefs = tiered.filter((d) => d.tier === "brief").length;
  notes.push(`${cuts} cut, ${trims} tightened. Tracker: ${tiered.length - briefs} in full, ${briefs} in brief.`);

  const next: NewsletterContentV2 = {
    ...c,
    editors_note: c.editors_note && story.length ? { ...c.editors_note, paragraphs: story } : c.editors_note,
    deal_tracker: tiered, below_radar: radar, top_headlines: heads, market_pulse: pulse,
  };
  return { content: next };
}

// ---------------------------------------------------------------------------
// Stage 4: headline
// ---------------------------------------------------------------------------
export async function stageHeadline(supabase: SupabaseClient, issue: Issue, _desk: DeskRow, notes: string[]) {
  const c = issue.content;
  if (!ai.configured()) { notes.push("No model configured; the drafted subject stands."); return {}; }
  const deals = c.deal_tracker ?? [];
  const radar = c.below_radar ?? [];
  const lead = deals.find((d) => d.featured);
  const names = [...new Set([
    ...deals.flatMap((d) => [d.sponsor, d.target, d.platform ?? ""]),
    // Below-the-radar items carry their names in the headline.
    ...radar.filter((r) => r.confirmed && r.found_via !== "SEC filing").flatMap((r) => r.headline.match(/\b[A-Z][\w&.'-]+(?:\s+[A-Z][\w&.'-]+)*/g) ?? []),
  ].map((n) => n.trim()).filter((n) => n.length >= 3))];
  // Never built on a lender, a lender-loan borrower, or a signal nobody has confirmed.
  const barred = [...new Set([
    ...deals.flatMap((d) => (d.lender ?? "").split(/[,;]/).map((l) => l.replace(/\(.*?\)/g, "").trim().split(/\s+/).slice(0, 2).join(" "))),
    ...radar.filter((r) => !r.confirmed || r.found_via === "SEC filing").flatMap((r) => (r.headline.match(/\b[A-Z][\w&.'-]+(?:\s+[A-Z][\w&.'-]+)*/g) ?? []).slice(0, 2)),
  ].filter((b) => b.length >= 4 && !names.some((n) => n.toLowerCase() === b.toLowerCase())))];
  const { data: sent } = await supabase.from("newsletters").select("subject, content").eq("status", "sent").neq("id", issue.id).order("sent_at", { ascending: false }).limit(6);
  const recent = ((sent ?? []) as { subject: string; content: { subject_type?: string } | null }[]).map((n) => ({ subject: n.subject, type: n.content?.subject_type ?? null }));
  const ctx = { names, recent, barred };

  const system = `You write subject lines and headlines for The GP Pulse, a morning deal letter for lower middle market private equity. Readers are partners and VPs who get forty newsletters. They open the one whose subject tells them something happened to a company or a firm they know.

A SUBJECT LINE
- Names a company or a sponsor and says what happened, with a verb. "Garnett Station's roofing platform buys its ninth brand." "A fourth-generation ice cream maker sells, and Hershey takes a piece."
- 28 to 62 characters. Sentence case. One story only.
- Not a tally ("30 deals this week"), not a label ("Industrials update"), not two stories joined by "and" or "while", not a question, no colon, no dash, no date words ("this week", "today").
- Never public markets or rates. Never a lender. Nothing about how the letter is made.
- Plain words a banker would say out loud. No "quietly", "heats up", "in focus", "signals", "amid".

Write 12 subject lines of different kinds:
- at least 6 on THE STORY's deal, each from a different angle (the buyer, the seller, the trade, the number, who else is in it, what is odd about it);
- 3 on other deals in the issue that could carry it alone;
- 2 on a pattern across named deals in the issue, naming at least one of them;
- at most 1 built on a count.
Each gets a preheader: one sentence, at most 90 characters, that adds a second fact and does not repeat the subject.

Then 6 headlines for THE STORY: 5 to 9 words, a claim with a verb, naming the company or the sponsor.

Use only names and facts in the material below.

OUTPUT: JSON only.
{"subjects": [{"subject": "", "preheader": ""}], "headlines": [""]}`;
  const user = `THE STORY (${lead ? `${lead.sponsor} / ${lead.target}` : "top of the issue"}):
${c.editors_note?.headline ?? ""}
${(c.editors_note?.paragraphs ?? []).join("\n")}

BELOW THE RADAR (ours alone):
${radar.filter((r) => r.confirmed && r.found_via !== "SEC filing").map((r) => `- ${r.headline}. ${r.body ?? ""}`).join("\n") || "(none)"}

DEALS IN THE ISSUE:
${deals.map((d) => `- ${d.summary ?? `${d.sponsor} / ${d.target}`}${d.tier === "brief" ? "" : " [runs in full]"}`).join("\n") || "(none)"}

RECENT SUBJECT LINES (do not open the same way):
${recent.map((r) => `- ${r.subject}`).join("\n") || "(none)"}`;

  let out: { subjects?: SubjectCandidate[]; headlines?: string[] } | null = null;
  const ms = Math.min(80_000, timeLeft() - 10_000);
  try { out = parseJSON(await within(ms, ai.chat("", system, user, { tier: "editorial", maxTokens: 1800, timeoutMs: ms }))); }
  catch (e) { notes.push(`Headline pass failed (${String(e).slice(0, 120)}); the drafted subject stands.`); return {}; }

  // The drafted subject competes with the rest. If nothing beats it, it runs.
  const candidates: SubjectCandidate[] = [...(out?.subjects ?? []).map((s) => ({ subject: tidy(s.subject ?? ""), preheader: s.preheader ? tidy(s.preheader).slice(0, 110) : undefined })), { subject: issue.subject, preheader: issue.preheader ?? undefined }];
  const { chosen, scored } = pickSubject(candidates, ctx);
  // The front-page rules that can hold an issue still apply; a subject that would trip them is not chosen.
  const lenders = barred;
  const ok = (s: string) => !lintIssue({ subject: s, paragraphs: ["x"], lenders }).some((p) => /subject/i.test(p));
  const winner = (chosen && ok(chosen.subject) ? chosen : scored.find((s) => !s.rejected && s.score >= MIN_SUBJECT_SCORE && ok(s.subject))) ?? null;

  const heads = pickSubject([...(out?.headlines ?? []).map((h) => ({ subject: tidy(h ?? "") })), ...(c.editors_note?.headline ? [{ subject: c.editors_note.headline }] : [])], { names, barred });
  const headline = heads.chosen?.subject ?? null;

  const update: { subject?: string; preheader?: string | null; content?: NewsletterContentV2 } = {};
  let next = c;
  if (winner && winner.subject !== issue.subject) {
    update.subject = winner.subject;
    update.preheader = winner.preheader ?? issue.preheader;
    notes.push(`Subject: "${issue.subject}" → "${winner.subject}" (${winner.type}, score ${winner.score}).`);
  } else notes.push(winner ? `Subject kept: "${issue.subject}" beat ${scored.length - 1} alternatives.` : "No candidate passed the rules; the drafted subject stands.");
  // The kind of the subject that actually runs, whether the desk chose it or not.
  const type = winner?.type ?? scored.find((s) => s.subject === issue.subject.trim().replace(/\s+/g, " "))?.type ?? null;
  next = { ...next, subject_type: type };
  if (headline && c.editors_note && headline !== c.editors_note.headline) { next = { ...next, editors_note: { ...c.editors_note, headline } }; notes.push(`Lede headline: "${c.editors_note.headline}" → "${headline}".`); }
  update.content = next;
  return { ...update, headline: { chosen: winner?.subject ?? issue.subject, type, subjects: scored.slice(0, 14), story_headlines: heads.scored.slice(0, 8) } };
}
