// Deal stories: the checks a drafted story has to pass, and the desk stage that writes one per
// reported deal. The model and the database are stood in for; what is tested is what the writer
// is shown and what happens to its answer.
import { emptyContent, type NewsletterContentV2 } from "../content.ts";
import { ai, type DeskRow, type Issue, type Packet, REPORTED, stageStories, STAGES, startStage } from "../../edit-desk/stages.ts";
import { compactDeals, dealScore } from "../layout.ts";
import { aboutDeal, checkStory, quotations, quoteAllowed, type Story, storyFeedback, storyPath, storySystem, unknownNames, wordCount } from "../stories.ts";

const ok = (v: unknown, msg: string) => { if (!v) throw new Error(msg); };
const eq = (a: unknown, b: unknown, msg: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };

// Invented for the test. Not reporting.
const PAGE = `Harlow Fastener Supply has been acquired by Meridian Industrial, a portfolio company of Calder Ridge Partners. The transaction closed on November 6, 2026.
Harlow was founded in 1993 by current chief executive Dana Harlow with her father, Roy Harlow, out of a single 4,000-square-foot warehouse in Odessa, Texas. The company distributes industrial fasteners and gaskets to the energy infrastructure market from six distribution centers across Texas, New Mexico, Oklahoma and Colorado.
"We chose a buyer that would keep every one of our branches open and our people in their jobs," said Dana Harlow, chief executive of Harlow.
Meridian serves manufacturers from more than 100 locations in seven countries. Meridian has closed 26 add-on acquisitions since its acquisition by Calder Ridge in 2021, and 38 throughout its history. Stonegate Advisors was financial adviser to Harlow.`;
const FACTS = [
  "Calder Ridge Partners closed Calder Ridge Fund V in January 2024 with $1.5 billion of commitments against a $1.25 billion target.",
  "Calder Ridge Partners acquired Meridian Industrial in 2021.",
  "Harlow Fastener Supply is headquartered in Odessa, Texas.",
];
const KEY = "d:calder ridge partners|harlow fastener supply";
const packet = (page: string | null = PAGE): Packet => ({
  key: KEY, label: "Meridian Industrial (Calder Ridge Partners) / Harlow Fastener Supply",
  printed: "Calder Ridge Partners. Harlow Fastener Supply. Meridian Industrial. add-on. Industrials. TX.", page,
  facts: FACTS.map((text) => ({ text, urls: ["https://example.com/x"] })), history: [],
});
const material = (quiet = false, page: string | null = PAGE) => ({ material: [packet(page).label, packet(page).printed, page ?? "", ...FACTS].join(" "), page, quiet });

const STORY: Story = {
  headline: "Meridian Industrial buys Harlow, a Texas fastener distributor",
  dek: "The deal is the 26th add-on for Meridian since Calder Ridge Partners bought it in 2021.",
  paragraphs: [
    "Meridian Industrial, the industrial supplier owned by Calder Ridge Partners, bought Harlow Fastener Supply, an Odessa, Texas, distributor of fasteners and gaskets to the energy infrastructure market.",
    "The purchase is Meridian's 26th add-on acquisition since Calder Ridge bought the company in 2021 and its 38th overall. It gives Meridian six distribution centers across Texas, New Mexico, Oklahoma and Colorado.",
    "The deal closed Nov. 6. The price wasn't disclosed. Stonegate Advisors was financial adviser to Harlow.",
    "Dana Harlow, the chief executive, founded the company in 1993 with her father, Roy Harlow, in a single 4,000-square-foot warehouse in Odessa.",
    "\"We chose a buyer that would keep every one of our branches open and our people in their jobs,\" Ms. Harlow said.",
    "Meridian serves manufacturers from more than 100 locations in seven countries. Calder Ridge closed its fifth fund, Calder Ridge Fund V, in January 2024 with $1.5 billion of commitments against a $1.25 billion target.",
  ],
  brief: "Meridian Industrial, owned by Calder Ridge Partners, bought Harlow Fastener Supply, an Odessa, Texas, distributor of fasteners and gaskets to the energy infrastructure market. It is Meridian's 26th add-on since Calder Ridge bought it in 2021. Harlow, founded in 1993, runs six distribution centers in four states.",
};
const withPara = (i: number, text: string): Story => ({ ...STORY, paragraphs: STORY.paragraphs.map((p, j) => (j === i ? text : p)) });

Deno.test("a story's address is the deal page's address", () => {
  eq(storyPath({ id: "5930d864-133b-474a-9374-9ad59c08fd0a", sponsor: "Bertram Capital Management", target: "Barnhart Bolt & Special Fasteners" }), "/deals/bertram-capital-management-barnhart-bolt-and-special-fasteners-5930d864", "slug and id");
  eq(storyPath({ id: "aaaaaaa1-0000-0000-0000-000000000000", sponsor: "Altas Partners; Leonard Green & Partners", target: "Cache Valley Fire Protection" })?.endsWith("-aaaaaaa1"), true, "two sponsors");
  eq(storyPath({ id: "7", sponsor: "A", target: "B" }), null, "no usable id, no address");
});

Deno.test("a story that keeps to its packet runs whole", () => {
  const c = checkStory(STORY, material());
  eq(c.refused, null, "not refused");
  eq(c.removed, [], "nothing cut");
  eq(c.story?.paragraphs.length, 6, "six paragraphs");
  eq(c.story?.headline, STORY.headline, "headline kept");
  ok(wordCount(c.story!.brief) >= 35, "the brief is kept");
});

Deno.test("a sentence the packet does not support is cut, and the rest runs", () => {
  // A figure nobody reported.
  let c = checkStory(withPara(2, "The deal closed Nov. 6. Meridian paid about 7.5 times EBITDA. Stonegate Advisors was financial adviser to Harlow."), material());
  ok(c.story && !c.story.paragraphs.join(" ").includes("7.5"), "invented multiple is gone");
  ok(c.story!.paragraphs[2].includes("Stonegate"), "the sentences around it stay");
  ok(c.removed[0].why.includes("figure"), "and the desk says why");
  // A name from memory.
  c = checkStory(withPara(1, `${STORY.paragraphs[1]} The Permian Basin is the busiest oil field in the country.`), material());
  ok(c.story && !c.story.paragraphs.join(" ").includes("Permian"), "a place the packet never mentions is gone");
  // Arithmetic.
  c = checkStory(withPara(3, `${STORY.paragraphs[3]} That makes Harlow a 33-year-old company.`), material());
  ok(c.story && !c.story.paragraphs.join(" ").includes("33"), "an age worked out from the founding year is gone");
  // The trail, promotion, and the desk's own voice.
  for (const [bad, why] of [
    ["Harlow confirmed the sale in a press release on its website.", "found"],
    ["Harlow is a leading provider of unmatched customer service.", "promotional"],
    ["Our read: Calder Ridge will keep buying.", "opinion"],
    ["Will Meridian keep buying?", "opinion"],
  ]) {
    c = checkStory(withPara(5, `${STORY.paragraphs[5]} ${bad}`), material());
    ok(c.story && !c.story.paragraphs.join(" ").includes(bad), `cut: ${bad}`);
    ok(c.removed.some((r) => r.why.includes(why)), `reason given for: ${bad}`);
  }
});

Deno.test("a quotation runs only when the announcement holds it word for word, and only one runs", () => {
  eq(quotations(STORY.paragraphs[4]).length, 1, "one quotation found");
  ok(quoteAllowed(quotations(STORY.paragraphs[4])[0], PAGE), "the announcement's own words");
  let c = checkStory(withPara(4, "\"We chose a buyer that will keep all of our branches open,\" Ms. Harlow said."), material());
  ok(c.story && !c.story.paragraphs.join(" ").includes("We chose"), "a reworded quotation does not run");
  c = checkStory(STORY, { ...material(), page: null });
  ok(c.story && !c.story.paragraphs.join(" ").includes("We chose"), "nor one with no announcement to check it against");
  c = checkStory({ ...STORY, paragraphs: [...STORY.paragraphs, STORY.paragraphs[4]] }, material());
  eq(c.story?.paragraphs.filter((p) => p.includes("We chose")).length, 1, "a second quotation is cut");
});

Deno.test("a deal the buyer did not announce carries no attribution and no quotation", () => {
  const c = checkStory(STORY, material(true));
  ok(c.story, "the story still runs");
  ok(!/\bsaid\b/.test(c.story!.paragraphs.join(" ")), "nobody 'said' anything");
  ok(c.story!.paragraphs.join(" ").includes("wasn't disclosed"), "that no price was given may still be stated");
  ok(storySystem({ quiet: true, lead: false }).includes("was not announced") && !storySystem({ quiet: false, lead: false }).includes("was not announced"), "and the writer is told");
});

Deno.test("no story when the opening, the headline or the length does not hold up", () => {
  let c = checkStory(withPara(0, "Meridian Industrial paid $90 million for Harlow Fastener Supply of Odessa, Texas."), material());
  eq(c.story, null, "the opening carried an invented price");
  ok(c.refused?.includes("opening"), "refused for the opening");
  c = checkStory({ ...STORY, headline: "Meridian pays 9x for a Texas fastener distributor" }, material());
  ok(c.refused?.includes("headline"), "headline with an invented multiple");
  c = checkStory({ ...STORY, paragraphs: STORY.paragraphs.slice(0, 2) }, material());
  ok(c.refused?.includes("words"), "too thin to be a story");
  eq(checkStory(null, material()).story, null, "no draft");
  // What goes back to the writer names the sentence and the reason.
  const raw = withPara(2, "The deal closed Nov. 6 at 7.5 times EBITDA.");
  ok(storyFeedback(raw, checkStory(raw, material())).some((f) => f.includes("7.5")), "feedback names the figure");
});

Deno.test("names: the packet's own words pass, the writer's memory does not", () => {
  eq(unknownNames("Meridian bought Harlow in Odessa, Texas, on Nov. 6, the company's chief executive, Dana Harlow, said.", material().material), [], "all in the packet");
  eq(unknownNames("The buyer is based in Cleveland.", material().material), ["Cleveland"], "a city nobody reported");
  eq(unknownNames("Cleveland is where the buyer is.", material().material), [], "a sentence's first word proves nothing either way");
  ok(aboutDeal(PAGE, "Harlow Fastener Supply, Inc.") && !aboutDeal(PAGE, "Barnhart Bolt"), "a page is about the deal when it names the company");
});

// --- the stage ---------------------------------------------------------------------------------

// deno-lint-ignore no-explicit-any
const db = (tables: Record<string, unknown[]>, saved: unknown[] = []): any => ({
  from: (t: string) => {
    // deno-lint-ignore no-explicit-any
    const chain: any = new Proxy({}, { get: (_o, k) => k === "then" ? (res: (v: unknown) => void) => res({ data: tables[t] ?? [] }) : k === "upsert" ? (rows: unknown[]) => { saved.push(...rows); return chain; } : () => chain });
    return chain;
  },
});
const ROW = { id: "5930d864-133b-474a-9374-9ad59c08fd0a", sponsor: "Calder Ridge Partners", target: "Harlow Fastener Supply", duplicate_of: null };
const issue = (): Issue => {
  const content: NewsletterContentV2 = {
    ...emptyContent("daily"),
    editors_note: { headline: "A lead", paragraphs: ["A story about another deal."] },
    deal_tracker: [
      { sponsor: "Other Capital", target: "Lead Co", deal_type: "platform", sector: "Industrials", enterprise_value_millions: 90, ebitda_millions: null, ev_ebitda_multiple: null, figures_disclosed: true, summary: "Other Capital bought Lead Co.", source: "x", source_url: null, featured: true },
      { sponsor: "Calder Ridge Partners", target: "Harlow Fastener Supply", platform: "Meridian Industrial", deal_type: "add-on", sector: "Industrials", hq_state: "TX", enterprise_value_millions: null, ebitda_millions: null, ev_ebitda_multiple: null, figures_disclosed: false, summary: "Meridian Industrial acquired Harlow Fastener Supply.", source: "x", source_url: null },
      { sponsor: "Third Partners", target: "Priced Co", deal_type: "exit", sector: "Healthcare", enterprise_value_millions: 120, ebitda_millions: null, ev_ebitda_multiple: null, figures_disclosed: true, summary: "Third Partners sold Priced Co.", source: "x", source_url: null },
    ],
  };
  return { id: "n40", subject: "s", preheader: null, issue_number: 40, edition: "daily", content };
};
const desk = (packets: Packet[]): DeskRow => ({ newsletter_id: "n40", before: null, packets, notes: [], headline: null, stages: {} });

Deno.test("stories: one per reported deal, saved to its page, with the short version kept on the issue", async () => {
  ok(STAGES.indexOf("stories") === STAGES.indexOf("write") + 1 && STAGES.indexOf("stories") < STAGES.indexOf("edit"), "after the Lede is written, before the edit");
  ok(REPORTED.daily >= 6, "enough deals are reported out to fill the email's list");
  startStage();
  ai.configured = () => true;
  let system = "", shown = "";
  ai.chat = (_k, s, user) => { system = s; shown = user; return Promise.resolve(JSON.stringify(withPara(2, "The deal closed Nov. 6 at 7.5 times EBITDA. Stonegate Advisors was financial adviser to Harlow."))); };
  const saved: { deal_id: string; newsletter_id: string; headline: string; body: string[]; brief: string; words: number }[] = [];
  const notes: string[] = [];
  const out = await stageStories(db({ deals: [ROW], deal_stories: [] }, saved), issue(), desk([packet()]), notes) as { content?: NewsletterContentV2 };
  ok(system.includes("deals reporter") && shown.includes("founded in 1993") && shown.includes("TODAY IS"), "the writer gets the story brief, the packet and the date");
  eq(saved.length, 1, "one story saved");
  eq([saved[0].deal_id, saved[0].newsletter_id, saved[0].headline], [ROW.id, "n40", STORY.headline], "against the deal and the issue");
  ok(!saved[0].body.join(" ").includes("7.5") && saved[0].body.join(" ").includes("Stonegate"), "without the figure nobody reported");
  const d = out.content!.deal_tracker.find((x) => x.target === "Harlow Fastener Supply")!;
  eq(d.story, { id: ROW.id, path: "/deals/calder-ridge-partners-harlow-fastener-supply-5930d864", headline: STORY.headline, brief: STORY.brief }, "the issue keeps the address, headline and brief");
  eq(out.content!.editors_note, issue().content.editors_note, "the Lede is not touched");
  ok(notes.some((n) => n.includes("Story on")) && notes.some((n) => n.includes("7.5")), "the desk log says what ran and what was cut");
  // In the email's list a written-up add-on outranks a bare one, and carries its story.
  ok(dealScore(d) >= 2, "a story lifts the deal");
  const top = compactDeals(out.content!).top;
  eq(top.find((t) => t.deal?.target === "Harlow Fastener Supply")?.story?.headline, STORY.headline, "the list item carries the story");
});

Deno.test("stories: nothing is linked when the story fails, the deal has no page, or the table is missing", async () => {
  startStage();
  ai.configured = () => true;
  // The writer invents the price in the opening: no story, no link, the issue is untouched.
  ai.chat = () => Promise.resolve(JSON.stringify(withPara(0, "Meridian Industrial paid $90 million for Harlow Fastener Supply of Odessa, Texas.")));
  let notes: string[] = [];
  let saved: unknown[] = [];
  let out = await stageStories(db({ deals: [ROW], deal_stories: [] }, saved), issue(), desk([packet()]), notes) as { content?: NewsletterContentV2 };
  eq([out.content, saved.length], [undefined, 0], "nothing saved, nothing changed");
  ok(notes.some((n) => n.startsWith("No story on")), "and the log says so");
  // The deal is not in the tracker: there is no page to put a story on.
  ai.chat = () => Promise.resolve(JSON.stringify(STORY));
  notes = []; saved = [];
  out = await stageStories(db({ deals: [], deal_stories: [] }, saved), issue(), desk([packet()]), notes) as { content?: NewsletterContentV2 };
  eq([out.content, saved.length], [undefined, 0], "no page, no story");
  // A failed model call never fails the stage.
  ai.chat = () => Promise.reject(new Error("overloaded"));
  notes = [];
  out = await stageStories(db({ deals: [ROW], deal_stories: [] }), issue(), desk([packet()]), notes) as { content?: NewsletterContentV2 };
  eq(out.content, undefined, "the draft stands");
  // A packet with nothing read at the source gets no story at all.
  let called = false;
  ai.chat = () => { called = true; return Promise.resolve("{}"); };
  out = await stageStories(db({ deals: [ROW], deal_stories: [] }), issue(), desk([{ ...packet(null), facts: [], history: ["2026-11-01: add-on, Other Co."] }]), []) as { content?: NewsletterContentV2 };
  ok(!called && out.content === undefined, "the writer is not even asked");
});

Deno.test("stories: a deal that already has a story from an earlier issue keeps it", async () => {
  startStage();
  ai.configured = () => true;
  let called = false;
  ai.chat = () => { called = true; return Promise.resolve(JSON.stringify(STORY)); };
  const saved: unknown[] = [];
  const out = await stageStories(db({ deals: [ROW], deal_stories: [{ deal_id: ROW.id, newsletter_id: "n39", headline: "The first headline", brief: "The first brief, which ran with an earlier issue and stays as it was written." }] }, saved), issue(), desk([packet()]), []) as { content?: NewsletterContentV2 };
  ok(!called && saved.length === 0, "nothing is rewritten");
  eq(out.content!.deal_tracker[1].story?.headline, "The first headline", "the issue links the story that exists");
});
