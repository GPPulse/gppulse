// The desk's rules, tested against copy that actually ran. Every "before" line below is from
// issue #28 (Dec 11, 2026), the issue the desk was built to fix.
import { citedFacts } from "../ai.ts";
import type { DealRow, RadarItem } from "../content.ts";
import {
  editAllowed, figures, findings, jargon, pickForReporting, pickSubject, printedOnDeal, repeatedPatterns, restates, scoreSubject,
  tableRecital, tierDeals, ungrounded,
} from "../desk.ts";

const eq = (a: unknown, b: unknown, msg: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };
const ok = (v: unknown, msg: string) => { if (!v) throw new Error(msg); };

const deal = (o: Partial<DealRow>): DealRow => ({
  sponsor: "Sponsor", target: "Target", deal_type: "platform", sector: "Industrials", enterprise_value_millions: null, ebitda_millions: null,
  ev_ebitda_multiple: null, figures_disclosed: false, summary: null, source: "x", source_url: null, ...o,
});
const peakRock = deal({ sponsor: "Peak Rock Capital", target: "Action Industries", advisors: "Angle Advisors (sell-side)",
  summary: "Peak Rock Capital acquired Action Industries, a value-added distributor of garage and overhead door components for residential and commercial markets." });
const gmt = deal({ sponsor: "GMT Venture Partners", target: "Mass cytometry business of Standard BioTools", deal_type: "carve-out", sector: "Healthcare", seller_type: "corporate",
  summary: "GMT Venture Partners completed its acquisition of the mass cytometry business from Standard BioTools, which will operate under its existing name with Fraser McLeod as CEO." });
const caseStudy = deal({ sponsor: "Case Study Capital Partners", target: "Gallaher Fleet Solutions",
  summary: "Case Study Capital Partners acquired a majority stake in Gallaher Fleet Solutions, which services heavy-duty trucks and trailers for commercial fleets around Charlotte, North Carolina.",
  file: ["Banks on its closed deals in our archive: Bravaldo Capital Advisors, Founders Advisors, FTI Consulting (32 deals)"] });

Deno.test("a take that repeats its own item is caught", () => {
  ok(restates("Peak Rock bought a garage door components distributor, with Angle Advisors on the sell side.", printedOnDeal(peakRock)), "Peak Rock take restates the blurb and the advisor line");
  ok(restates("A corporate carve-out of Standard BioTools' mass cytometry unit, keeping its name and installing Fraser McLeod as CEO.", printedOnDeal(gmt)), "GMT take restates the blurb");
  ok(restates("Case Study's file shows 32 closed deals with FTI Consulting among its banks, so a Charlotte heavy-duty fleet service business fits a sponsor that has done this repeatedly.", printedOnDeal(caseStudy)), "a take built on the file block printed under it restates");
  ok(restates("Interesting deal.", printedOnDeal(peakRock)), "two words is not a take");
});

Deno.test("a take with reporting in it stands", () => {
  ok(!restates("Action has sold door hardware out of Ohio since 1972 and the founding family rolled a third of its equity. Peak Rock already owns a window maker, so the dealers overlap.", printedOnDeal(peakRock)), "new facts are not a restatement");
});

Deno.test("one sentence frame used three times is a template", () => {
  const takes = [
    "Case Study's file shows 32 closed deals with FTI Consulting among its banks, so a Charlotte heavy-duty fleet service business fits a sponsor that has done this repeatedly.",
    "San Francisco Equity Partners has 25 closed deals in our archive, so a specialty grain platform is familiar ground.",
    "New State's file shows six closed deals with banks including CoveView, Agile Equity and FlatIrons.",
    "A fourth-generation founder sale, and The Hershey Company took a minority stake.",
  ];
  const hits = repeatedPatterns(takes);
  ok(hits.length >= 1, "the closed-deals frame is found");
  eq(hits[0].at, [0, 1, 2], "in the three takes that use it, not the fourth");
  eq(repeatedPatterns(takes.slice(2)).length, 0, "two takes are not a pattern");
});

Deno.test("bookkeeping showing through the copy is caught", () => {
  ok(jargon("We tracked 30 deals this week, 8 in Industrials by the weekly count, though the sector-pace table has Industrials at 6."), "sector-pace table");
  ok(jargon("The seller column is mostly blank: 80 of the 92 attributed sellers are unknown."), "seller column");
  ok(jargon("New State's file shows six closed deals."), "file shows");
  ok(jargon("San Francisco Equity Partners has 25 closed deals in our archive."), "in our archive");
  eq(jargon("The founding family kept a third of the equity and Peak Rock took the rest."), null, "plain deal copy passes");
  eq(jargon("We had this on Nov 18."), null, "a scoop line passes");
});

Deno.test("a paragraph that reads a table aloud is caught", () => {
  ok(tableRecital("We tracked 30 deals this week, 8 in Industrials by the weekly count, though the sector-pace table has Industrials at 6 against a prior four-week average of 8. Business Services is the larger gap: 2 against 5.3. Healthcare ran above its own pace at 5 against 4.3."), "Dec 11 Lede, first paragraph");
  ok(!tableRecital("FirstRidge bought Home Pride on Tuesday, its ninth brand since Garnett Station backed it in 2022. The $40 million roofer covers Nebraska and Iowa."), "three figures is a story");
});

Deno.test("figures are compared by value, in any spelling", () => {
  eq(figures("$1.2 billion fund, ninth add-on, 32 deals, 5.3x"), ["1200", "32", "5.3", "9"], "billion, ordinal, plain, multiple");
  eq(ungrounded("Its ninth brand, bought from a $1.2B fund raised in 2022.", "Garnett Station closed Fund V at $1.2 billion in 2022. Home Pride is the 9th add-on."), [], "all grounded");
  eq(ungrounded("The company has 450 employees and was founded in 1987.", "Founded in 1987 in Omaha."), ["450"], "a headcount nobody reported");
  eq(ungrounded("Two brothers run it.", "The Hale family owns the company."), [], "a small count in words is not a reported figure");
});

Deno.test("the editor may cut and tighten but not report", () => {
  const original = "Tree Care Partners did three at once alongside a refinancing, which is a platform that has stopped testing the model and started scaling it, in our view.";
  ok(editAllowed(original, "Tree Care Partners did three at once alongside a refinancing. The platform has stopped testing the model."), "shorter, same facts");
  ok(!editAllowed(original, "Tree Care Partners did three at once alongside a $200 million refinancing."), "a figure the writer did not have");
  ok(!editAllowed(original, "Tree Care Partners, backed by Kinderhook, did three at once."), "a name the writer did not have");
  ok(!editAllowed(original, ""), "an empty rewrite is not an edit");
});

Deno.test("findings name the rule and the item", () => {
  const f = findings([
    { id: "s0", kind: "story", text: "We tracked 30 deals this week, 8 in Industrials by the weekly count, though the sector-pace table has Industrials at 6 against a prior four-week average of 8. Business Services is the larger gap: 2 against 5.3." },
    { id: "d0", kind: "take", text: "Peak Rock bought a garage door components distributor, with Angle Advisors on the sell side.", printed: printedOnDeal(peakRock) },
    { id: "d1", kind: "take", text: "The founding family rolled a third of its equity and the CEO is staying through 2029.", printed: printedOnDeal(peakRock) },
  ]);
  eq(f.map((x) => `${x.id}:${x.rule}`).sort(), ["d0:restates", "s0:plumbing", "s0:recital"], "three findings, none on the reported take");
});

Deno.test("the reporter's hour goes to scoops and deals with something in them", () => {
  const radar: RadarItem[] = [
    { headline: "Kian Capital acquired Lone Star Pavers", body: "Kian Capital acquired Lone Star Pavers, a Texas hardscape contractor.", found_via: "Banker tombstone", source: "x", source_url: null, confirmed: true },
    { headline: "Acme Widgets took a new first-lien loan", body: "Terms.", found_via: "SEC filing", source: "x", source_url: null, confirmed: true },
    { headline: "Northlane adds Mystery Co", body: "Mystery Co is now a Northlane portfolio company.", found_via: "Portfolio page", source: "x", source_url: null, confirmed: false },
  ];
  const picks = pickForReporting([peakRock, caseStudy, deal({ sponsor: "A", target: "B", deal_type: "add-on" })], radar, 3);
  eq(picks[0].key, "r:kian capital acquired lone star pavers", "ours alone goes first");
  ok(!picks.some((p) => /first-lien|mystery/i.test(p.key)), "lender loans and unconfirmed signals are never reported out");
  eq(picks.length, 3, "capped");
});

Deno.test("the tracker is tiered: the lead and the deals with a take in full, the rest in a line", () => {
  const deals = [
    deal({ target: "Lead", featured: true }), deal({ target: "T1", editor_take: "a" }), deal({ target: "B1" }), deal({ target: "T2", editor_take: "b" }),
    deal({ target: "T3", editor_take: "c" }), deal({ target: "B2" }), deal({ target: "B3" }),
  ];
  const t = tierDeals(deals, 2);
  eq(t.map((d) => `${d.target}:${d.tier}`), ["Lead:full", "T1:full", "T2:full", "B1:brief", "T3:brief", "B2:brief", "B3:brief"], "two takes kept, in order, briefs after");
  eq(t.find((d) => d.target === "T3")?.editor_take, null, "a deal over the cap loses its take with its place");
  eq(tierDeals(deals.slice(0, 4), 2).every((d) => d.tier === "full"), true, "a short list is left alone");
});

Deno.test("subject lines: a headline beats a tally", () => {
  const ctx = { names: ["Garnett Station Partners", "Home Pride Contractors", "FirstRidge Service Partners", "Entrepreneurial Equity Partners (e2p)", "Hershey Creamery Company", "Peak Rock Capital"], recent: [], barred: ["TCW Steel"] };
  const tally = scoreSubject({ subject: "30 deals this week, Industrials led and Business Services fell off" }, ctx);
  const head = scoreSubject({ subject: "Garnett Station's roofing platform buys its ninth brand" }, ctx);
  ok(head.score > tally.score + 5, `the headline outscores the Dec 11 subject (${head.score} vs ${tally.score})`);
  eq(tally.type, "count", "typed as a count");
  eq(head.type, "deal", "typed as a deal");
  ok(scoreSubject({ subject: "Russell down 4.2% and deals still printed" }, ctx).rejected, "markets are rejected");
  ok(scoreSubject({ subject: "Why did Hershey buy into Hershey Creamery?" }, ctx).rejected, "questions are rejected");
  ok(scoreSubject({ subject: "TCW Steel City backs One Equity's piping deal" }, ctx).rejected, "a lender is rejected");
  ok(scoreSubject({ subject: "Roofing roll-ups heat up in the Midwest" }, ctx).rejected, "stock phrases are rejected");

  const { chosen, scored } = pickSubject([
    { subject: "30 deals this week, Industrials led and Business Services fell off" },
    { subject: "Hershey takes a stake as e2p buys Hershey Creamery" },
    { subject: "Industrials update" },
    { subject: "Hershey takes a stake as e2p buys Hershey Creamery" },
  ], ctx);
  eq(chosen?.subject, "Hershey takes a stake as e2p buys Hershey Creamery", "the deal headline is chosen");
  eq(scored.length, 3, "duplicates are dropped");
  eq(pickSubject([{ subject: "Industrials update" }, { subject: "Markets and the Fed" }], ctx).chosen, null, "nothing good enough means the drafted subject stands");
});

Deno.test("subject lines rotate: the same opening three days running is marked down", () => {
  const names = ["Peak Rock Capital", "Action Industries"];
  const fresh = scoreSubject({ subject: "Peak Rock buys a garage door distributor" }, { names, recent: [] });
  const stale = scoreSubject({ subject: "Peak Rock buys a garage door distributor" }, { names, recent: [{ subject: "Peak Rock sells its packaging business" }] });
  ok(stale.score < fresh.score, "opening like yesterday costs points");
});

Deno.test("research keeps only what the search tied to a source", () => {
  const facts = citedFacts([
    { type: "text", text: "Here is what I found. " },
    { type: "text", text: "Garnett Station Partners closed its fifth fund at $1.2 billion in 2022.", citations: [{ url: "https://example.com/a" }, { url: "https://example.com/a" }] },
    { type: "text", text: "It is probably the largest roofing roll-up in the Midwest." },
    { type: "text", text: "Short.", citations: [{ url: "https://example.com/b" }] },
    { type: "text", text: "Home Pride Contractors was founded in Omaha in 1985.", citations: [{ url: "not-a-url" }] },
    { type: "web_search_tool_result" },
  ]);
  eq(facts, [{ text: "Garnett Station Partners closed its fifth fund at $1.2 billion in 2022.", urls: ["https://example.com/a"] }], "uncited and unsourced lines are dropped");
});
