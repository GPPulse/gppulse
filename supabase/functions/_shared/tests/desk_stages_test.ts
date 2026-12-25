// The four desk stages run end to end on issue #28's tracker, with the model and the database
// stood in for. What is tested is everything around the model: what it is shown, and what
// happens to its answer (figures nobody reported, restated takes, a failed call).
import { emptyContent, type NewsletterContentV2 } from "../content.ts";
import { ai, type DeskRow, type Issue, type Packet, stageEdit, stageHeadline, stageReport, stageWrite, startStage } from "../../edit-desk/stages.ts";
import { ISSUE_28, ISSUE_28_SUBJECT } from "./issue28.ts";

const ok = (v: unknown, msg: string) => { if (!v) throw new Error(msg); };
const eq = (a: unknown, b: unknown, msg: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };

// A query builder that answers every chain with the rows given for its table.
// deno-lint-ignore no-explicit-any
const db = (tables: Record<string, unknown[]>): any => ({
  from: (t: string) => {
    // deno-lint-ignore no-explicit-any
    const chain: any = new Proxy({}, { get: (_o, k) => k === "then" ? (res: (v: unknown) => void) => res({ data: tables[t] ?? [] }) : () => chain });
    return chain;
  },
});

const issue = (): Issue => {
  const content: NewsletterContentV2 = {
    ...emptyContent("weekly"),
    editors_note: { headline: "Business Services went cold while Healthcare ran", paragraphs: ["We tracked 30 deals this week, 8 in Industrials by the weekly count, though the sector-pace table has Industrials at 6 against a prior four-week average of 8. Business Services is the larger gap: 2 against 5.3."] },
    deal_tracker: ISSUE_28.map((d) => ({ ...d })),
  };
  return { id: "n28", subject: ISSUE_28_SUBJECT, preheader: "Business Services ran at 2 against a 5.3 average.", issue_number: 28, edition: "weekly", content };
};
const desk = (packets: Packet[] = []): DeskRow => ({ newsletter_id: "n28", before: null, packets, notes: [], headline: null, stages: {} });

const LEAD = "d:garnett station partners|home pride contractors";
const HERSHEY = "d:entrepreneurial equity partners (e2p)|hershey creamery company";
const PEAK = "d:peak rock capital|action industries";
// Invented for the test. Not reporting.
const FACTS: Record<string, string[]> = {
  [LEAD]: ["FirstRidge Service Partners was formed by Garnett Station Partners in 2022.", "Home Pride Contractors was founded in Omaha in 1985 by the Hale family.", "Garnett Station Partners closed its fifth fund at $1.2 billion in 2023."],
  [HERSHEY]: ["Hershey Creamery Company was founded in 1894 and is not related to The Hershey Company."],
  [PEAK]: ["Action Industries is based in Cleveland, Ohio."],
};

Deno.test("report: a packet per chosen deal, built from cited facts and the sponsor's earlier deals", async () => {
  startStage();
  ai.configured = () => true;
  ai.research = (_s, user) => Promise.resolve((Object.entries(FACTS).find(([k]) => user.toLowerCase().includes(k.split("|")[1])) ?? ["", []])[1].map((text) => ({ text, urls: ["https://example.com/x"] })));
  const notes: string[] = [];
  const { packets } = await stageReport(db({ deals: [{ target: "Roof Co", platform: "FirstRidge Service Partners", deal_type: "add-on", sector: "Industrials", announced_on: "2026-11-20", summary: "FirstRidge acquired Roof Co of Kansas." }] }), issue(), desk(), notes);
  eq(packets.length, 7, "seven deals reported out for the Friday issue");
  ok(packets.some((p) => p.key === LEAD && p.facts.length === 3), "the first pass's featured deal is among them, with its facts");
  ok(packets.every((p) => p.page === null), "no source page without a source address");
  ok(packets[0].history[0].includes("Roof Co"), "the sponsor's earlier deals are in the packet");
});

const packets = (): Packet[] => [LEAD, HERSHEY, PEAK].map((key) => {
  const d = ISSUE_28.find((x) => `d:${x.sponsor}|${x.target}`.toLowerCase() === key)!;
  return { key, label: `${d.sponsor} / ${d.target}`, printed: `${d.sponsor}. ${d.target}. ${d.summary} ${d.advisors ?? ""}`, page: null, facts: (FACTS[key] ?? []).map((text) => ({ text, urls: ["https://example.com/x"] })), history: [] };
});

const STORY = [
  "FirstRidge Service Partners bought Home Pride Contractors this week, a roofer the Hale family has run out of Omaha since 1985. It is the ninth brand Garnett Station has put into the platform since forming it in 2022, and the first in Nebraska and Iowa.",
  "Nine brands in about three years is a pace that only works when the seller keeps the name on the trucks. Home Pride keeps its own, like the eight before it, and the family stays on to run the branch. That is the offer every roofing founder in the Midwest is now hearing from someone.",
  "Garnett Station is investing from a $1.2 billion fund closed in 2023, which is large for a business built out of owner-operated roofers. The fund needs the platform to keep buying, and a platform that has to keep buying pays up for the next Home Pride. Our read: founders of regional roofers with a clean book have more leverage this winter than the platform's pace suggests, because the buyer cannot stop. Low conviction on how long that lasts.",
];

Deno.test("write: the Lede becomes one reported story; an invented figure and a restated take do not run", async () => {
  startStage();
  ai.configured = () => true;
  let shown = "";
  ai.chat = (_k, _system, user) => {
    shown = user;
    return Promise.resolve(JSON.stringify({
      lead_key: LEAD, headline: "Garnett Station's roofing platform buys its ninth brand", paragraphs: STORY,
      takes: [
        { key: HERSHEY, take: "Hershey Creamery has made ice cream since 1894 and has never been part of The Hershey Company, which makes the minority stake the first tie between the two names." },
        { key: PEAK, take: "Action Industries does about $85 million in revenue, which puts it at the top of Peak Rock's range." },
      ],
    }));
  };
  const notes: string[] = [];
  const out = await stageWrite(db({}), issue(), desk(packets()), notes) as { content?: NewsletterContentV2 };
  ok(shown.includes("founded in Omaha in 1985") && shown.includes("ALREADY PRINTED"), "the writer is shown the reporting and what is already printed");
  const c = out.content!;
  eq(c.editors_note?.headline, "Garnett Station's roofing platform buys its ninth brand", "new headline");
  eq(c.editors_note?.paragraphs.length, 3, "new story");
  const by = (t: string) => c.deal_tracker.find((d) => d.target === t)!;
  ok(by("Home Pride Contractors").featured && by("Home Pride Contractors").editor_take === null, "the story's deal is the lead and carries no second take");
  eq(c.deal_tracker.filter((d) => d.featured).length, 1, "one lead");
  ok(by("Hershey Creamery Company").editor_take?.includes("1894"), "a take from the reporting runs");
  eq(by("Action Industries").editor_take, null, "a take with a revenue figure nobody reported does not");
  ok(c.deal_tracker.find((d) => d.sponsor === "Phorcys Capital Partners")?.editor_take, "deals that were not reported out keep the first pass's take for the editor to judge");
});

Deno.test("write: a figure nobody reported never runs", async () => {
  startStage();
  // In the body: the sentence comes out and the rest of the story runs.
  ai.chat = () => Promise.resolve(JSON.stringify({ lead_key: LEAD, headline: "Garnett Station's roofing platform buys its ninth brand", paragraphs: [`${STORY[0]} The price was 11x EBITDA on $14 million.`, STORY[1], STORY[2]], takes: [] }));
  let notes: string[] = [];
  const before = issue();
  let out = await stageWrite(db({}), before, desk(packets()), notes) as { content?: NewsletterContentV2 };
  ok(!out.content?.editors_note?.paragraphs.join(" ").includes("11x"), "the invented sentence is gone");
  eq(out.content?.editors_note?.paragraphs.join(" "), STORY.join(" "), "and nothing else is");
  // In the headline: the story is built on it, so the first draft's Lede stands.
  ai.chat = () => Promise.resolve(JSON.stringify({ lead_key: LEAD, headline: "Garnett Station pays 11x for a Nebraska roofer", paragraphs: STORY, takes: [] }));
  notes = [];
  out = await stageWrite(db({}), before, desk(packets()), notes) as { content?: NewsletterContentV2 };
  eq(out.content?.editors_note, before.content.editors_note, "the Lede is left as it was");
  ok(notes.some((n) => n.includes("could not be grounded")), "and the desk says why");
});

Deno.test("write: the story only runs on a deal that was read at the source", async () => {
  startStage();
  // The lead deal's packet holds nothing but our own tracker history: no announcement, no cited facts.
  const blind = packets().map((p) => p.key === LEAD ? { ...p, facts: [], history: ["2026-11-20: add-on for FirstRidge Service Partners, Roof Co (Industrials)."] } : p);
  let sentBack = "";
  ai.chat = (_k, _system, user) => {
    if (user.includes("SENT BACK")) sentBack = user;
    return Promise.resolve(JSON.stringify({ lead_key: LEAD, headline: "Garnett Station's roofing platform buys another brand", paragraphs: ["Home Pride Contractors, the Omaha roofer, has a new owner. FirstRidge Service Partners, the Garnett Station Partners roofing platform, bought the business and the family that ran it stays on to manage the branch under its own name on the trucks and on the invoices that go out to homeowners.", "The seller keeps the name. That is how FirstRidge has bought before, and it is the offer regional roofing founders across the Midwest are now hearing from more than one buyer with a platform to fill and a fund that needs it to keep growing through purchases.", "Our read: founders of regional roofers with a clean book have leverage this winter, because the buyer cannot stop buying. Low conviction on how long that lasts, since the pace depends on lenders staying open to roofing rollups and on storm seasons that keep the backlog full."], takes: [] }));
  };
  const notes: string[] = [];
  const before = issue();
  const out = await stageWrite(db({}), before, desk(blind), notes) as { content?: NewsletterContentV2 };
  ok(sentBack.includes("no announcement and no reporting"), "the writer is told to pick a deal that was read");
  eq(out.content?.editors_note, before.content.editors_note, "the unread story does not replace the Lede");
  ok(notes.some((n) => n.startsWith("UNVERIFIED LEDE")), "and the desk flags it for the pre-send check");
});

Deno.test("write: a failed model call changes nothing", async () => {
  startStage();
  ai.chat = () => Promise.reject(new Error("529 overloaded"));
  const notes: string[] = [];
  eq(await stageWrite(db({}), issue(), desk(packets()), notes), {}, "no change");
});

Deno.test("edit: restated and templated takes are cut, the editor cannot add facts, and the tracker is tiered", async () => {
  startStage();
  const i = issue();
  i.content.editors_note = { headline: "Garnett Station's roofing platform buys its ninth brand", paragraphs: [...STORY] };
  const viking = i.content.deal_tracker.findIndex((d) => d.sponsor === "Viking Global Investors");
  const gennx = i.content.deal_tracker.findIndex((d) => d.sponsor === "GenNx360 Capital Partners");
  ai.chat = () => Promise.resolve(JSON.stringify([
    { id: `d${viking}`, action: "tighten", text: "Viking is a large crossover fund, not a typical LMM sponsor. Addtronics is a consolidator, which implies an add-on pipeline." },
    { id: `d${gennx}`, action: "tighten", text: "GenNx360 paid $40 million for ChillCo." },
    { id: "s1", action: "cut" },
    { id: "zz", action: "cut" },
  ]));
  const notes: string[] = [];
  const { content: c } = await stageEdit(db({}), i, desk(), notes) as { content: NewsletterContentV2 };
  const take = (s: string) => c.deal_tracker.find((d) => d.sponsor === s)?.editor_take ?? null;
  eq(take("Peak Rock Capital"), null, "a take that repeats its blurb is cut whatever the editor said");
  eq(take("San Francisco Equity Partners"), null, "the closed-deals template is cut");
  eq(take("Viking Global Investors"), "Viking is a large crossover fund, not a typical LMM sponsor. Addtronics is a consolidator, which implies an add-on pipeline.", "a tightened take runs");
  eq(take("GenNx360 Capital Partners"), null, "an edit that adds a price is refused, and the original falls to the bookkeeping rule");
  ok(notes.some((n) => n.startsWith("Refused an edit")), "the refusal is on the record");
  eq(c.editors_note?.paragraphs.length, 2, "the editor may cut a story paragraph when enough story is left");
  const full = c.deal_tracker.filter((d) => d.tier === "full"), brief = c.deal_tracker.filter((d) => d.tier === "brief");
  ok(full.length <= 7 && brief.length >= 23 && full.length + brief.length === 30, `tiered: ${full.length} in full, ${brief.length} in brief`);
  ok(brief.every((d) => !d.editor_take), "no brief carries a take");
});

Deno.test("edit: with no model the fixed rules and the tiering still run", async () => {
  startStage();
  ai.configured = () => false;
  const { content: c } = await stageEdit(db({}), issue(), desk(), []) as { content: NewsletterContentV2 };
  ai.configured = () => true;
  ok(c.deal_tracker.filter((d) => d.editor_take).length <= 5, "restated takes are gone");
  ok(c.deal_tracker.some((d) => d.tier === "brief"), "briefs are marked");
});

Deno.test("headline: a dozen candidates, scored; the tally loses", async () => {
  startStage();
  const i = issue();
  i.content.deal_tracker[0].featured = true;
  ai.chat = () => Promise.resolve(JSON.stringify({
    subjects: [
      { subject: "Garnett Station's roofing platform buys its ninth brand", preheader: "Home Pride takes FirstRidge into Nebraska and Iowa." },
      { subject: "Hershey takes a stake as e2p buys Hershey Creamery", preheader: "A fourth-generation ice cream maker sells." },
      { subject: "TCW Steel City backs One Equity's EPIC Piping buyout" },
      { subject: "Roofing roll-ups heat up" }, { subject: "Is roofing the new HVAC?" },
    ],
    headlines: ["Garnett Station keeps buying roofers", "Roofing update"],
  }));
  const notes: string[] = [];
  const out = await stageHeadline(db({ newsletters: [{ subject: "Peak Rock sells a packaging business", content: { subject_type: "deal" } }] }), i, desk(), notes) as { subject?: string; preheader?: string; content: NewsletterContentV2; headline: { subjects: { subject: string; rejected: boolean }[] } };
  eq(out.subject, "Garnett Station's roofing platform buys its ninth brand", "the deal headline runs");
  eq(out.preheader, "Home Pride takes FirstRidge into Nebraska and Iowa.", "with its preheader");
  eq(out.content.subject_type, "deal", "and its kind is recorded for the open-rate comparison");
  eq(out.content.editors_note?.headline, "Garnett Station keeps buying roofers", "story headline chosen the same way");
  ok(out.headline.subjects.find((s) => s.subject.startsWith("TCW"))?.rejected, "a subject built on the lender is rejected");
  ok(out.headline.subjects.some((s) => s.subject === ISSUE_28_SUBJECT), "the drafted subject competed");
});

Deno.test("headline: when nothing passes, the drafted subject stands", async () => {
  startStage();
  ai.chat = () => Promise.resolve(JSON.stringify({ subjects: [{ subject: "Markets and the Fed" }, { subject: "Deals!" }], headlines: [] }));
  const out = await stageHeadline(db({}), issue(), desk(), []) as { subject?: string };
  eq(out.subject, undefined, "no new subject");
});
