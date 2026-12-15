import { pickDeskDeals, printedIn, TrackerDeal } from "../desk_rows.ts";

const now = new Date("2026-12-15T00:00:00Z");
const row = (o: Partial<TrackerDeal>): TrackerDeal => ({
  id: crypto.randomUUID(), sponsor: "Foundation Investment Partners", target: "Marsh Power Tools", deal_type: "add-on", sector: "Industrials",
  enterprise_value_millions: null, ebitda_millions: null, ev_ebitda_multiple: null, figures_disclosed: false, summary: "Spartan Tool Supply bought Marsh Power Tools.",
  source: "Foundation Investment Partners", source_url: "https://example.com/a", article_id: null, hidden: false, duplicate_of: null,
  announced_on: "2026-12-11", created_at: "2026-12-14T20:00:00Z", ...o,
});
const none = printedIn([]);
const ok = (c: boolean, msg: string) => { if (!c) throw new Error(msg); };

Deno.test("a hand-entered row runs", () => {
  const got = pickDeskDeals([row({})], none, [], now);
  ok(got.length === 1 && got[0].target === "Marsh Power Tools", "one deal");
  ok(!("id" in got[0]) && !("article_id" in got[0]) && !("_announced" in got[0]), "only issue fields are carried");
});

Deno.test("rows with an article, hidden rows and duplicates stay out", () => {
  ok(pickDeskDeals([row({ article_id: crypto.randomUUID() })], none, [], now).length === 0, "article");
  ok(pickDeskDeals([row({ hidden: true })], none, [], now).length === 0, "hidden");
  ok(pickDeskDeals([row({ duplicate_of: crypto.randomUUID() })], none, [], now).length === 0, "duplicate");
});

Deno.test("old and undated rows stay out", () => {
  ok(pickDeskDeals([row({ announced_on: "2026-11-20" })], none, [], now).length === 0, "announced long ago");
  ok(pickDeskDeals([row({ announced_on: null })], none, [], now).length === 0, "no date");
  ok(pickDeskDeals([row({ created_at: "2026-12-01T00:00:00Z" })], none, [], now).length === 0, "entered long ago");
});

Deno.test("a deal an issue already carried does not run again", () => {
  const tracker = printedIn([{ deal_tracker: [{ sponsor: "x", target: "Marsh Power Tools, LLC" }] }]);
  ok(pickDeskDeals([row({})], tracker, [], now).length === 0, "in a sent tracker");
  const radar = printedIn([{ below_radar: [{ headline: "Foundation added Marsh Power Tools to Spartan", body: null }] }]);
  ok(pickDeskDeals([row({})], radar, [], now).length === 0, "in a sent radar item");
});

Deno.test("a deal the article queue produced today is not doubled", () => {
  ok(pickDeskDeals([row({})], none, [{ target: "Marsh Power Tools Inc." }], now).length === 0, "same company today");
  ok(pickDeskDeals([row({}), row({ target: "Marsh Power Tools Inc" })], none, [], now).length === 1, "two rows, one company");
});

Deno.test("bad rows stay out, newest first, capped", () => {
  ok(pickDeskDeals([row({ target: "(unnamed)" }), row({ sponsor: "Acme", target: "Acme" }), row({ sponsor: "" })], none, [], now).length === 0, "bad rows");
  const words = ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir", "Ginkgo", "Hickory", "Ironwood", "Juniper", "Koa", "Larch", "Maple", "Nutmeg", "Oak", "Pine", "Quince", "Redwood", "Spruce", "Teak"];
  const trades = ["Plumbing", "Roofing", "Paving"];
  const many = Array.from({ length: 60 }, (_, i) => row({ target: `${words[i % 20]} ${trades[Math.floor(i / 20)]}`, announced_on: i === 59 ? "2026-12-14" : "2026-12-09" }));
  const got = pickDeskDeals(many, none, [], now);
  ok(got.length === 40, `cap, got ${got.length}`);
  ok(got[0].target === many[59].target, "newest first");
});

Deno.test("a deal a sent issue carried under another name does not run again", () => {
  // The three names issue No. 30 printed by hand, against the tracker's own names for the same deals.
  const sent = printedIn([{ deal_tracker: [
    { sponsor: "The Sterling Group; TorQuest Partners", target: "Excel Industries" },
    { sponsor: "Nickolas Asset Management", target: "American Tool & Mold's Clearwater plant" },
    { sponsor: "Webster Equity Partners", target: "Beacon Behavioral's Louisiana hospitals" },
  ] }]);
  const rows = [
    row({ sponsor: "The Sterling Group; TorQuest Partners", target: "Excel Industries (Hustler Turf Equipment)" }),
    row({ sponsor: "Nickolas Asset Management", target: "American Tool & Mold Clearwater tooling facility" }),
    row({ sponsor: "Webster Equity Partners", target: "Beacon Behavioral Partners Louisiana hospitals" }),
  ];
  ok(pickDeskDeals(rows, sent, [], now).length === 0, "printed under another name");
  // The same sponsor's other deal, and another sponsor's deal with one shared word, still run.
  const others = [row({ sponsor: "Nickolas Asset Management", target: "Gulf Coast Mold Works" }), row({ sponsor: "Acme Capital", target: "Excel Dental Partners" })];
  ok(pickDeskDeals(others, sent, [], now).length === 2, "different deals run");
});
