import { buildPlatformIndex, findPlatform, ownerLine, ownerNote, platformKey } from "../platforms.ts";

const eq = (a: unknown, b: unknown, msg: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };
const now = new Date("2026-12-14T20:00:00Z");
const page = "2026-12-13T19:00:00Z";

// Rows as they stood in the tracker on Dec 14, 2026, and names as portfolio pages list them.
const deals = [
  { sponsor: "Lightyear Capital; BHMS Investments", platform: "Inszone Insurance Services", target: "Green Acres Ag Insurance", deal_type: "add-on", announced_on: "2026-12-09" },
  { sponsor: "HGGC", platform: "Apella Wealth", target: "Strategic Wealth Advisors", deal_type: "add-on", announced_on: "2026-12-08" },
  { sponsor: "Mill Point Capital", platform: null, target: "Aceable", deal_type: "platform", announced_on: "2026-12-14" },
  { sponsor: "May River Capital", platform: null, target: "Parameter (formerly RLE Technologies)", deal_type: "exit", announced_on: "2026-12-03" },
  { sponsor: "Old Owner Partners", platform: null, target: "Chroma Color Corporation", deal_type: "platform", announced_on: "2024-03-01" },
  { sponsor: "Arsenal Capital Partners", platform: null, target: "Chroma Color Corporation", deal_type: "platform", announced_on: "2026-11-16" },
  { sponsor: "Somebody Capital", platform: "Duplicate Row Co", target: "X", deal_type: "add-on", announced_on: "2026-12-01", duplicate_of: "abc" },
];
const firms = [
  { name: "Valley Ridge Investment Partners", portfolio_names: ["Keystone Foam", "Summit", "Access"], portfolio_checked_at: page },
  { name: "Tecum Capital", portfolio_names: ["Keystone Foam Corporation", "Primo Fasteners"], portfolio_checked_at: page },
  { name: "May River Capital", portfolio_names: ["Parameter", "NSL Analytical"], portfolio_checked_at: page },
  { name: "Stale Page Partners", portfolio_names: ["Long Gone Manufacturing"], portfolio_checked_at: "2026-09-01T00:00:00Z" },
  { name: "Alpha Equity", portfolio_names: ["Meridian Group"], portfolio_checked_at: page },
  { name: "Beta Capital", portfolio_names: ["Meridian Group"], portfolio_checked_at: page },
  { name: "Gamma Partners", portfolio_names: ["Meridian Group", "Trucordia Insurance Services"], portfolio_checked_at: page },
  { name: "No List Capital", portfolio_names: null, portfolio_checked_at: page },
];
const index = buildPlatformIndex(deals, firms, [], { now });

Deno.test("names too common to match on are not filed", () => {
  eq(platformKey("Summit"), "", "one common word");
  eq(platformKey("Access"), "", "short single word");
  eq(platformKey("National Services Group"), "", "all generic words");
  eq(platformKey("Inszone Insurance Services, LLC"), "inszone insurance services", "suffix dropped");
  eq(platformKey("Parameter (formerly RLE Technologies)"), "parameter", "bracketed alias dropped");
});

Deno.test("the tracker says who owns a platform, newest row first", () => {
  eq(index.get("inszone insurance services")?.sponsor, "Lightyear Capital; BHMS Investments", "add-on row");
  eq(index.get("aceable")?.sponsor, undefined, "seven letters, one word: too short to match on");
  eq(index.get("chroma color")?.sponsor, "Arsenal Capital Partners", "newer owner replaces older");
  eq(index.has("duplicate row"), false, "duplicate rows are not evidence");
});

Deno.test("a sold company is not brought back by a portfolio page that still lists it", () => {
  eq(index.has("parameter"), false, "exit clears it");
  eq(index.get("nsl analytical")?.sponsor, "May River Capital", "the rest of that page still counts");
});

Deno.test("portfolio pages: co-investors kept, collisions and stale pages left out", () => {
  eq(index.get("keystone foam"), { platform: "Keystone Foam", sponsor: "Tecum Capital; Valley Ridge Investment Partners", basis: "portfolio page", as_of: "2026-12-13" }, "two sponsors, one distinctive name");
  eq(index.has("meridian"), false, "three sponsors listing one name are three companies");
  eq(index.has("long gone manufacturing"), false, "page not read in three weeks");
});

Deno.test("the desk's own entries override, and can retire a company", () => {
  const withDesk = buildPlatformIndex(deals, firms, [
    { platform: "Singer Industrial", sponsor: "Example Sponsor", as_of: "2026-12-14" },
    { platform: "Keystone Foam", sponsor: "x", active: false },
  ], { now });
  eq(withDesk.get("singer industrial")?.basis, "desk", "desk entry");
  eq(withDesk.has("keystone foam"), false, "retired by the desk");
});

Deno.test("a headline's buyer is found, under its full or its shortened name", () => {
  eq(findPlatform("Inszone Insurance Services Acquires Joe W. McMullan Insurance, Adding 50 Years of Community Service in Bandera, Texas", index)?.sponsor, "Lightyear Capital; BHMS Investments", "full name");
  eq(findPlatform("Inszone Insurance acquires Texas Hill Country agency", index)?.platform, "Inszone Insurance Services", "shortened name");
  eq(findPlatform("Keystone Foam Announces Its Acquisition of Foam Products Corporation in St. Louis, MO", index)?.sponsor, "Tecum Capital; Valley Ridge Investment Partners", "acquisition of");
  eq(findPlatform("Apella Wealth Expands into Arizona with Addition of Strategic Wealth Advisors", index)?.sponsor, "HGGC", "expands into");
  eq(findPlatform("Local agency acquired by Inszone Insurance Services", index)?.platform, "Inszone Insurance Services", "passive");
  eq(findPlatform("Trucordia acquires Eastern Michigan Agencies", index)?.sponsor, "Gamma Partners", "one distinctive word of a longer name");
});

Deno.test("no match when the company is the one being bought, or nothing is being bought", () => {
  eq(findPlatform("Cohu acquires Keystone Foam", index), null, "target, not buyer");
  eq(findPlatform("Inszone Insurance Services names new chief financial officer", index), null, "no deal verb");
  eq(findPlatform("Summit acquires Access", index), null, "common names never filed");
});

Deno.test("no note when the article already names the sponsor", () => {
  eq(findPlatform("Apella Wealth acquires Strategic Wealth Advisors", index, "Apella, which is backed by HGGC, said..."), null, "sponsor in the body");
  eq(findPlatform("Lightyear-backed Inszone Insurance Services acquires agency", index), null, "sponsor in the headline");
});

Deno.test("the notes say whose record it is and that the text wins", () => {
  const o = index.get("keystone foam")!;
  if (!/our records show Keystone Foam is a portfolio company of Tecum Capital; Valley Ridge Investment Partners \(portfolio page, as of 2026-12-13\)/.test(ownerNote(o))) throw new Error(ownerNote(o));
  if (!/go by the text/.test(ownerNote(o))) throw new Error("text must win");
  eq(ownerLine(o), "On file: Keystone Foam is a portfolio company of Tecum Capital; Valley Ridge Investment Partners (as of 2026-12-13).", "extractor line");
});
