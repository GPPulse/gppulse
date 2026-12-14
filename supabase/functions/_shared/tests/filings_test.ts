import { buildIndex, dealNameFrom, firmKeys, hqState, matchFiling, parseFormD, personKey, signalFor, words, type Filing, type WatchFirm } from "../filings.ts";

const eq = (a: unknown, b: unknown, msg: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };

// Sponsor and issuer names below are real pairs from the watchlist and from Form Ds filed Nov–Dec 2026.
// "Northgate Example Partners" and every person named are made up.
const FIRMS: WatchFirm[] = [
  { id: "1", name: "Meaningful Partners", headquarters: "Los Angeles, CA" },
  { id: "2", name: "Renovo Capital", headquarters: "Dallas, TX" },
  { id: "3", name: "Northern Shore Capital", headquarters: "Boston, MA" },
  { id: "4", name: "Curewell Capital Management", headquarters: "Salt Lake City, Utah" },
  { id: "5", name: "Brenton Point Capital Partners", headquarters: "Boston, MA" },
  { id: "6", name: "Juniper Capital Advisors", headquarters: "Houston, TX" },
  { id: "7", name: "Juniper Capital Management", headquarters: "Chicago, IL" },
  { id: "8", name: "Frontier Growth", headquarters: "Charlotte, NC" },
  { id: "9", name: "Summer Street Capital Partners", headquarters: "Buffalo, NY" },
  { id: "10", name: "Banner Ridge Partners", headquarters: "New York, NY" },
  { id: "11", name: "Lineage Capital", headquarters: "Boston, MA" },
  { id: "12", name: "Blue Point Capital Partners", headquarters: "Cleveland, OH" },
  { id: "13", name: "Winterfell Investments", headquarters: null },
  { id: "14", name: "Braemont Capital", headquarters: "Dallas, TX" },
  { id: "15", name: "Northgate Example Partners", headquarters: "Coral Gables, FL", team: ["Pat D. Sample", "Jamie Placeholder", "Dana Fixture"] },
  { id: "16", name: "Blue Sea Capital", headquarters: "West Palm Beach, FL" },
  { id: "17", name: "The Riverside Company", headquarters: "Cleveland, OH" },
];
const IDX = buildIndex(FIRMS);
const PE = "Private Equity Fund", POOL = "Pooled Investment Fund";
const filing = (issuer: string, over: Partial<Filing> = {}): Filing => ({ issuer, fundType: PE, industry: POOL, state: "", total: null, sold: null, related: [], ...over });
const hit = (issuer: string, over: Partial<Filing> = {}) => { const m = matchFiling(filing(issuer, over), IDX); return m ? [m.firm, m.kind, m.dealName, m.confidence] : null; };

Deno.test("firm names: whole name and distinctive lead-in", () => {
  eq(firmKeys("Blue Point Capital Partners"), { full: "blue point capital partners", stem: "blue point" }, "blue point");
  eq(firmKeys("The Riverside Company"), { full: "riverside company", stem: "riverside" }, "the/company");
  eq(firmKeys("Trivest Partners, L.P."), { full: "trivest partners", stem: "trivest" }, "legal ending");
  eq(firmKeys("Capital Partners"), { full: "capital partners", stem: "capital" }, "never reduced to nothing");
  eq(words("Fresh Kitchen Co-Investment L.P.").map((w) => w.low), ["fresh", "kitchen", "coinvestment", "lp"], "co-invest is one word");
});

Deno.test("co-invest and deal vehicles point at the deal", () => {
  eq(hit("Meaningful Partners Fresh Kitchen Co-Investment LP"), ["Meaningful Partners", "deal_vehicle", "Fresh Kitchen", "high"], "whole name");
  eq(hit("Northern Shore Capital AAS Co-Invest LP"), ["Northern Shore Capital", "deal_vehicle", "AAS", "high"], "short deal name");
  eq(hit("Curewell Capital Utah SPV, LP"), ["Curewell Capital Management", "deal_vehicle", "Utah", "high"], "the firm's name without its last word");
  eq(hit("Summer Street ASC, LLC"), ["Summer Street Capital Partners", "deal_vehicle", "ASC", "medium"], "two-word lead-in, no vehicle word");
});

Deno.test("a one-word name needs the home state, the people, or a plain vehicle name", () => {
  eq(hit("Renovo Kelley Create Aggregator, LP", { state: "TX" }), ["Renovo Capital", "deal_vehicle", "Kelley Create", "medium"], "state agrees");
  eq(hit("Renovo Kelley Create Aggregator, LP", { state: "NY" }), null, "state disagrees");
  eq(hit("Winterfell Sunspear SPV, LLC", { fundType: "Other Investment Fund" }), ["Winterfell Investments", "deal_vehicle", "Sunspear", "medium"], "no home state on file, vehicle name");
  eq(hit("Winterfell Brewing Fund, LLC"), null, "no home state on file, no vehicle word");
  eq(hit("Braemont Partners II LP", { state: "TX" }), ["Braemont Capital", "fund", null, "medium"], "a fund, not a deal");
});

Deno.test("funds are not mistaken for deals", () => {
  eq(hit("Brenton Point Capital Partners 2005 Co-Invest Fund, LP"), ["Brenton Point Capital Partners", "fund", null, "high"], "co-invest fund");
  eq(hit("Blue Sea Capital Fund IV LP"), ["Blue Sea Capital", "fund", null, "high"], "numbered fund");
  eq(hit("Banner Ridge Small Buyouts II, LP"), ["Banner Ridge Partners", "fund", null, "medium"], "strategy words are not a deal name");
  eq(hit("Blue Point Capital Partners Discovery Fund II, L.P."), ["Blue Point Capital Partners", "fund", null, "high"], "a named strategy fund");
});

Deno.test("false friends are left alone", () => {
  eq(hit("Juniper Co-Invest III, LP"), null, "two firms share the lead-in");
  eq(hit("Frontier Packaging Holdings, LLC"), null, "an everyday word");
  eq(hit("Lineage Cell Therapeutics, Inc.", { fundType: null, industry: "Biotechnology" }), null, "an operating company");
  eq(hit("Blue Point Brewing LLC", { fundType: null, industry: "Restaurants" }), null, "a shared lead-in on an operating company");
  eq(hit("Riverside Apartments Investors LLC", { fundType: null, industry: "Residential", state: "OH" }), null, "riverside is an everyday word even with investors in the name");
  eq(hit("Acme Robotics, Inc.", { fundType: null, industry: "Other Technology" }), null, "nothing in common");
});

Deno.test("people on the filing: two from one firm, on an operating company, is a portfolio company", () => {
  eq(personKey("Pat D. Sample"), "pat sample", "middle initial");
  eq(personKey("SAMPLE"), "", "one name is not a person");
  const op = { fundType: null, industry: "Manufacturing", state: "OH" };
  eq(hit("Acme Fasteners Holdings, LLC", { ...op, related: ["Pat Sample", "JAMIE PLACEHOLDER", "Lee Owner"] }), ["Northgate Example Partners", "portfolio_company", "Acme Fasteners", "high"], "two partners");
  eq(hit("Acme Fasteners Holdings, LLC", { ...op, related: ["Pat Sample", "Lee Owner"] }), null, "one shared name is not enough");
  const m = matchFiling(filing("Northgate Example Acme Co-Invest, L.P.", { state: "FL", related: ["Pat Sample", "Dana Fixture"] }), IDX);
  eq([m?.basis, m?.confidence, m?.kind, m?.dealName], ["name+people", "high", "deal_vehicle", "Acme"], "name and people agree");
});

Deno.test("deal name drops vehicle words, numerals and years", () => {
  eq(dealNameFrom(words("Kelley Create Aggregator II 2026 A")), "Kelley Create", "kelley create");
  eq(dealNameFrom(words("Growth Opportunities Fund III")), null, "nothing left");
});

Deno.test("home state from a city line", () => {
  eq([hqState("Dallas, TX"), hqState("Salt Lake City, Utah"), hqState("CA"), hqState("London"), hqState(null)], ["TX", "UT", "CA", null, null], "states");
});

Deno.test("the editor's note says what was filed and that it is unconfirmed", () => {
  const f = filing("Meaningful Partners Fresh Kitchen Co-Investment LP", { sold: 18_400_000, total: 20_000_000, firstSale: "2026-11-24", filedAt: "2026-12-01T15:00:00Z", related: ["Pat Sample"] });
  const s = signalFor(f, matchFiling(f, IDX)!, "https://www.sec.gov/x-index.htm")!;
  eq(s.headline, 'Filing: Meaningful Partners vehicle for "Fresh Kitchen" (Form D)', "headline");
  for (const part of ["$18M sold", "of a $20M offering", "first sale 2026-11-24", "on 2026-12-01", "high confidence", "Pat Sample", "Unconfirmed"]) if (!s.body.includes(part)) throw new Error(`body lacks ${part}: ${s.body}`);
  const fund = filing("Blue Sea Capital Fund IV LP");
  eq(signalFor(fund, matchFiling(fund, IDX)!, "u"), null, "funds make no deal note");
});

Deno.test("parseFormD reads issuer, amounts, first sale and every related person", () => {
  const xml = `<edgarSubmission><primaryIssuer><entityName>Renovo Kelley Create Aggregator, LP</entityName><issuerAddress><city>Dallas</city><stateOrCountry>TX</stateOrCountry><stateOrCountryDescription>TEXAS</stateOrCountryDescription></issuerAddress></primaryIssuer>
  <relatedPersonsList><relatedPersonInfo><relatedPersonName><firstName>Pat</firstName><middleName>R.</middleName><lastName>Sample</lastName></relatedPersonName><relatedPersonAddress><stateOrCountry>NY</stateOrCountry></relatedPersonAddress></relatedPersonInfo>
  <relatedPersonInfo><relatedPersonName><firstName>N/A</firstName><lastName>Renovo GP &amp; Co</lastName></relatedPersonName></relatedPersonInfo>
  <relatedPersonInfo><relatedPersonName><firstName>Dana</firstName><lastName>Fixture</lastName></relatedPersonName></relatedPersonInfo></relatedPersonsList>
  <offeringData><industryGroup><industryGroupType>Pooled Investment Fund</industryGroupType><investmentFundInfo><investmentFundType>Private Equity Fund</investmentFundType></investmentFundInfo></industryGroup>
  <typeOfFiling><newOrAmendment><isAmendment>false</isAmendment></newOrAmendment><dateOfFirstSale><value>2026-11-12</value></dateOfFirstSale></typeOfFiling>
  <offeringSalesAmounts><totalOfferingAmount>Indefinite</totalOfferingAmount><totalAmountSold>14250000</totalAmountSold></offeringSalesAmounts></offeringData></edgarSubmission>`;
  const p = parseFormD(xml);
  eq([p.issuer, p.state, p.country, p.fundType, p.industry, p.isAmendment, p.total, p.sold, p.indefinite, p.firstSale], ["Renovo Kelley Create Aggregator, LP", "TX", "TEXAS", "Private Equity Fund", "Pooled Investment Fund", false, null, 14250000, true, "2026-11-12"], "fields");
  eq(p.related, ["Pat Sample", "Dana Fixture"], "the issuer's state is not taken from a person's address, and a placeholder first name is skipped");
  eq(parseFormD("<x><dateOfFirstSale><yetToOccur>true</yetToOccur></dateOfFirstSale></x>", "Fallback LP").issuer, "Fallback LP", "fallback issuer");
});
