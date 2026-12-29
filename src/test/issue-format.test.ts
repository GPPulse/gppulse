import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { emptyContent, type DealRow, type NewsletterContentV2 } from "../../supabase/functions/_shared/content.ts";
import { LIMIT, renderIssueEmail } from "../../supabase/functions/_shared/email.ts";
import { dealCountLine, dealGroups, fundLedger, money, peopleByFirm, publisher, quoteCells, rundown, targetDesc } from "../../supabase/functions/_shared/layout.ts";
import { issueMain } from "../../api/_lib/pages.js";
import { IssueView } from "@/components/issue/IssueView";

// Placeholder firms and companies: fixtures for the layout, not reporting.
const opts = {
  siteUrl: "https://thegppulse.com", issueNumber: 30, issueDate: new Date("2026-12-15T11:55:00Z"), subject: "s", preheader: "p",
  webUrl: "https://thegppulse.com/archive/x", preferencesUrl: "https://thegppulse.com/preferences?token=t", unsubscribeUrl: "https://thegppulse.com/unsubscribe?token=t",
  postalAddress: "The GP Pulse · thegppulse.com", editorName: "The GP Pulse", editorTitle: "", referralCount: 0, referralUrl: "https://thegppulse.com/?ref=", firstName: null,
} as never;

const deal = (i: number, over: Partial<DealRow> = {}): DealRow => ({
  sponsor: `Sponsor ${i} Capital`, target: `Target ${i} Co`, deal_type: "platform", sector: "Industrials",
  enterprise_value_millions: null, ebitda_millions: null, ev_ebitda_multiple: null, figures_disclosed: false,
  summary: `Sponsor ${i} Capital acquired Target ${i} Co, a distributor of replacement parts for commercial fleets.`,
  source: "Example Wire", source_url: `https://example.com/deal-${i}`, ...over,
});
const market = [
  { symbol: "^GSPC", name: "S&P 500", unit: "index" as const, price: 7066.12, change: 19.7, changePercent: 0.28 },
  { symbol: "^TNX", name: "10Y Treasury", unit: "percent" as const, price: 4.88, change: -0.05, changePercent: -1 },
  { symbol: "SOFR", name: "SOFR", unit: "percent" as const, price: 4.15, change: 0, changePercent: 0 },
];
const issue = (over: Partial<NewsletterContentV2>): NewsletterContentV2 => ({ ...emptyContent("daily"), market_data: market, ...over });

const SECTION_LABELS = ["The Lede", "Below the Radar", ">Deals<", "Fund closes", ">People<", "Platform watch", "The Scoreboard", ">Headlines<", "Macro &amp; Credit", "Overheard", "The Read", ">Jobs<", "On the Market", "Classifieds", ">Funds and people<", ">Elsewhere<"];
const shown = (html: string) => SECTION_LABELS.filter((l) => html.includes(l));
// The full-width section headings, in order: each sits on a 2px rule.
const headings = (html: string) => [...html.matchAll(/border-top:2px solid [^;]+;padding:8px 0 10px 0;[^>]*><span[^>]*>([^<]+)<\/span>/g)].map((m) => m[1].replace("&amp;", "&"));

describe("the lines of the ledger", () => {
  it("says what the target does in a few words, from the summary", () => {
    expect(targetDesc({ target: "Action Industries", summary: "Peak Rock Capital acquired Action Industries, a value-added distributor of garage and overhead door components for residential and commercial markets." })).toBe("value-added distributor of garage and overhead door components");
    expect(targetDesc({ target: "Scarborough Company, Inc.", summary: "ETL Fund, led by Jeremy Hans, acquired Scarborough Company, a Dallas-area supplier of fabric labels, tags, and patches." })).toBe("Dallas-area supplier of fabric labels, tags, and patches");
    expect(targetDesc({ target: "Mojave Audio", summary: "Royer Labs, a Sounds Great Holdings portfolio company, acquired condenser microphone maker Mojave Audio; terms were not disclosed." })).toBe("condenser microphone maker");
    expect(targetDesc({ target: "Prosper at Wickliffe", summary: "Phorcys Capital Partners sold Prosper at Wickliffe, a senior living community, to an undisclosed buyer for $26.6 million." })).toBe("senior living community");
  });
  it("returns nothing rather than a guess when the summary has no such clause", () => {
    expect(targetDesc({ target: "Premier EuroCase", summary: "Olon Industries, a Georgetown, Ontario portfolio company, acquired Premier EuroCase to expand U.S. manufacturing footprint." })).toBeNull();
    expect(targetDesc({ target: "California Cereal Products", summary: null })).toBeNull();
    const [g] = dealGroups([deal(1, { summary: "Sponsor 1 Capital acquired Target 1 Co to expand in Ohio." })]);
    expect(g.blocks[0].entries[0]).toMatchObject({ desc: null, note: "Sponsor 1 Capital acquired Target 1 Co to expand in Ohio." });
  });
  it("uses the desk's own description when the issue carries one, and works without it", () => {
    expect(targetDesc({ target: "Acme", summary: "x", target_desc: "garage door parts distributor" })).toBe("garage door parts distributor");
  });
  it("keeps a disclosed price exact", () => {
    expect(money(26.6)).toBe("$26.6M");
    expect(money(675)).toBe("$675M");
    expect(money(1250)).toBe("$1.3B");
    expect(money(null)).toBe("");
  });
  it("groups deals as platforms, add-ons and exits, and leaves an empty group out", () => {
    const groups = dealGroups([deal(1), deal(2, { deal_type: "growth" }), deal(3, { deal_type: "exit" })]);
    expect(groups.map((g) => [g.key, g.label, g.count])).toEqual([["platforms", "Platforms and new investments", 2], ["exits", "Exits", 1]]);
    expect(dealGroups([deal(1)])[0].label).toBe("Platforms");
    expect(dealGroups([])).toEqual([]);
    expect(dealGroups(null)).toEqual([]);
  });
  it("puts several add-ons by one sponsor under that sponsor", () => {
    const addon = (i: number, sponsor: string, platform: string) => deal(i, { deal_type: "add-on", sponsor, platform });
    const [g] = dealGroups([addon(1, "Roofing Sponsor", "Roof Platform"), addon(2, "Other Sponsor", "Other Platform"), addon(3, "Roofing Sponsor", "Roof Platform")]);
    expect(g.blocks.map((b) => [b.kind, b.heading, b.entries.length])).toEqual([["sponsor", "Roofing Sponsor", 2], ["plain", null, 1]]);
    expect(g.blocks[0].entries[0]).toMatchObject({ buyer: "", via: "Roof Platform", verb: "adds" });
    expect(g.blocks[1].entries[0]).toMatchObject({ buyer: "Other Sponsor", via: "Other Platform" });
  });
  it("puts the data on one line and skips what was not disclosed", () => {
    const [g] = dealGroups([deal(1, { hq_state: "TX", seller_type: "founder", enterprise_value_millions: 26.6, ev_ebitda_multiple: 7.5, advisors: "Example Advisors (sell-side)", lender: "Example Credit" })]);
    expect(g.blocks[0].entries[0].data).toEqual(["Industrials", "TX", "Founder seller", "EV $26.6M", "7.5x EV/EBITDA", "Advisors: Example Advisors (sell-side)", "Lender: Example Credit"]);
    expect(dealGroups([deal(2, { sector: null })])[0].blocks[0].entries[0].data).toEqual([]);
  });
  it("gives the detail box to the lead deal only", () => {
    const [g] = dealGroups([deal(1, { featured: true, file: ["Second deal since Nov 23"] }), deal(2, { file: ["Not the lead"] })]);
    expect(g.blocks[0].entries.map((x) => x.file)).toEqual([["Second deal since Nov 23"], []]);
  });
  it("does not say a sponsor exits a company it bought", () => {
    const [g] = dealGroups([deal(1, { deal_type: "exit", summary: "Sponsor 1 Capital acquired Target 1 Co from Seller Partners." }), deal(2, { deal_type: "exit", summary: "Sponsor 2 Capital sold Target 2 Co to a strategic buyer." })]);
    expect(g.blocks[0].entries.map((x) => x.verb)).toEqual(["buys", "exits"]);
  });
  it("groups a long Friday list by sector", () => {
    const list = Array.from({ length: 8 }, (_, i) => deal(i, { sector: i < 5 ? "Industrials" : "Healthcare" }));
    const [g] = dealGroups(list, true);
    expect(g.blocks.map((b) => [b.kind, b.heading, b.entries.length])).toEqual([["sector", "Industrials", 5], ["sector", "Healthcare", 3]]);
    expect(dealGroups(list, false)[0].blocks.map((b) => b.kind)).toEqual(["plain"]);
  });
});

describe("the rundown", () => {
  it("opens with the day's deal count, then the two biggest items", () => {
    const c = issue({
      deal_tracker: [deal(1, { featured: true }), deal(2, { deal_type: "add-on", platform: "Platform Two" }), deal(3, { deal_type: "exit", enterprise_value_millions: 26.6, summary: "Sponsor 3 Capital sold Target 3 Co, a distributor of replacement parts for commercial fleets, for $26.6 million." })],
      fund_tracker: [{ firm: "Example Capital", fund_name: "Example Capital Fund I", status: "final_close", strategy: null, target_millions: 175, raised_millions: 270, fund_number: 1, headquarters: null, summary: null, source: "x", source_url: null }],
    });
    expect(rundown(c)).toEqual([
      "3 deals today: 1 platform, 1 add-on, 1 exit.",
      "Sponsor 1 Capital buys Target 1 Co, distributor of replacement parts for commercial fleets.",
      "Sponsor 3 Capital exits Target 3 Co, distributor of replacement parts for commercial fleets. EV $26.6M.",
    ]);
  });
  it("counts scoops, and says 'this week' on Friday", () => {
    expect(dealCountLine({ edition: "weekly", deal_tracker: [deal(1), deal(2)], below_radar: [{ headline: "h", body: null, found_via: "x", source: "x", source_url: null, confirmed: true }] })).toBe("2 deals this week: 2 platforms. Plus 1 reported only here.");
    expect(dealCountLine({ edition: "daily", deal_tracker: [deal(1)], below_radar: [] })).toBe("1 deal today.");
  });
  it("prints one set of numbers: the rundown, the Deals heading and the group headings agree", () => {
    // Issue No. 30 said 41 in the rundown, 40 on the Deals heading, and 16 against the rundown's 13 platforms.
    const tracker = [
      ...Array.from({ length: 13 }, (_, i) => deal(i)),
      ...Array.from({ length: 24 }, (_, i) => deal(100 + i, { deal_type: "add-on", platform: `Platform ${i}` })),
      deal(200, { deal_type: "growth" }), deal(201, { deal_type: "growth" }), deal(202, { deal_type: "carve-out" }),
      deal(300, { target: "" }), // a row the ledger cannot print is not counted anywhere
    ];
    const c = issue({ deal_tracker: tracker, below_radar: [{ headline: "A adds B", body: null, found_via: "x", source: "x", source_url: null, confirmed: true }] });
    expect(dealCountLine(c)).toBe("40 deals today: 13 platforms, 24 add-ons, 2 growth investments, 1 carve-out. Plus 1 reported only here.");
    const groups = dealGroups(c.deal_tracker);
    expect(groups.reduce((s, g) => s + g.count, 0)).toBe(40);
    expect(groups.map((g) => [g.label, g.count, g.detail])).toEqual([["Platforms and new investments", 16, "13 platforms, 2 growth investments, 1 carve-out"], ["Add-ons", 24, ""]]);
    const html = renderIssueEmail(c, opts);
    expect(html).toContain("41 today · 5 worth your time"); // the section counts the scoop too
    expect(html).toContain("All 41 deals today, with terms and advisors");
    expect(dealCountLine({ edition: "daily", deal_tracker: [], below_radar: c.below_radar })).toBe("1 deal today, reported only here.");
  });
  it("falls back to funds and people, and prints nothing when there is nothing", () => {
    const c = issue({
      fund_tracker: [{ firm: "Example Capital", fund_name: "Example Capital Fund I", status: "final_close", strategy: null, target_millions: 175, raised_millions: 270, fund_number: 1, headquarters: null, summary: null, source: "x", source_url: null }],
      people_moves: [{ id: "1", title: "Example Partners Appoints Pat Lee as Principal", summary: null, category: "people_moves", source: "x", source_url: null }],
    });
    expect(rundown(c)).toEqual(["Example Capital Fund I closes at $270M, 54% over its $175M target.", "People: 1 move at Example Partners."]);
    expect(rundown(issue({}))).toEqual([]);
  });
});

describe("people and funds", () => {
  it("groups people moves by firm and never prints the publisher", () => {
    const a = (title: string, summary: string | null = null, source = "Example Wire") => ({ id: title, title, summary, category: "people_moves", source, source_url: "https://example.com/p" });
    const groups = peopleByFirm([
      a("Example Partners Appoints Pat Lee as Principal - Example Journal"),
      a("Example Partners Names Sam Roe Vice President"),
      a("A leadership change with no firm up front"),
      a("Jo Park", "Promotion — Principal at Ridge Capital, previously Vice President. The title changed on the firm's team page; we found no announcement.", "Ridge Capital"),
    ]);
    expect(groups).toEqual([
      { firm: "Example Partners", moves: [{ text: "Appoints Pat Lee as Principal", url: "https://example.com/p" }, { text: "Names Sam Roe Vice President", url: "https://example.com/p" }] },
      { firm: null, moves: [{ text: "A leadership change with no firm up front", url: "https://example.com/p" }] },
      { firm: "Ridge Capital", moves: [{ text: "Jo Park, promoted to Principal from Vice President", url: "https://example.com/p" }] },
    ]);
    expect(JSON.stringify(groups)).not.toMatch(/Example Journal|team page|announcement/i);
  });
  it("splits the roundup line into its moves", () => {
    const groups = peopleByFirm([{ id: "m", title: "2 more moves today", summary: "Jo Park (Ridge Capital); Example Partners Hires Lee Wu as Associate (Example Wire — People)", category: "people_moves", source: "The GP Pulse tracker", source_url: "https://thegppulse.com/people-moves" }]);
    expect(groups).toEqual([{ firm: "Ridge Capital", moves: [{ text: "Jo Park", url: null }] }, { firm: "Example Partners", moves: [{ text: "Hires Lee Wu as Associate", url: null }] }]);
  });
  it("sets a fund's raise against its target, once per fund", () => {
    const f = (over: object) => ({ firm: "Example Capital", fund_name: "Example Capital Fund I", status: "final_close" as const, strategy: "Buyout (per Form D)", target_millions: 175, raised_millions: 270, fund_number: 1, headquarters: "Chicago", summary: null, source: "SEC Form D", source_url: null, ...over });
    const ledger = fundLedger([f({}), f({}), f({ fund_name: "Fund II", raised_millions: null, status: "launched" })]);
    expect(ledger.map((x) => [x.firm, x.name, x.amount, x.against, x.status, x.over, x.sub])).toEqual([
      ["", "Example Capital Fund I", "$270M", "of $175M target", "Final close", "54% over target", "Buyout · Chicago"],
      ["Example Capital", "Fund II", "$175M", "target", "In market", "", "Buyout · Chicago"],
    ]);
  });
  it("names a read's publisher without the feed label", () => {
    expect(publisher("GlobeNewswire \u2014 keyword private equity (27)")).toBe("GlobeNewswire");
    expect(publisher("Middle Market Growth (ACG)")).toBe("Middle Market Growth (ACG)");
  });
  it("prints rates in basis points and indexes without cents", () => {
    expect(quoteCells(market).map((q) => `${q.name} ${q.price} ${q.delta}`)).toEqual(["S&P 500 7,066 +0.28%", "10Y Treasury 4.88% −5 bps", "SOFR 4.15% 0 bps"]);
  });
});

describe("the issue email", () => {
  const two = issue({
    editors_note: { headline: "A two-deal day", paragraphs: ["One paragraph."] },
    deal_tracker: [deal(1, { featured: true, editor_take: "First platform since March." }), deal(2)],
    closing_line: "Two deals, both platforms.",
  });

  it("an issue with two deals prints the rundown, the Lede and the ledger, and no empty section", () => {
    const html = renderIssueEmail(two, opts);
    expect(shown(html)).toEqual(["The Lede", ">Deals<"]);
    expect(html).toContain("2 deals today: 2 platforms.");
    expect(html).not.toMatch(/Add-ons|Exits|n\/d|announced today/);
    // The lead deal is told in the Lede; the list carries the other one.
    expect(html).toContain("<b>Sponsor 2 Capital buys</b> ");
    expect(html).not.toContain("<b>Sponsor 1 Capital buys</b>");
    expect(html).toContain("distributor of replacement parts for commercial fleets");
    expect(html).toContain("Two deals, both platforms.");
  });

  it("a busy weekday has six headings under the rundown: the small sections share one, each keeping its own label", () => {
    const art = (i: number) => ({ id: `a${i}`, title: `Story ${i}`, summary: "A summary.", source: "Example Wire", source_url: `https://example.com/s${i}`, why_it_matters: "Because." }) as never;
    const item = (i: number) => ({ id: `e${i}`, headline: `Item ${i}`, body: "Body.", url: null, attribution: null }) as never;
    const busy = issue({
      editors_note: { headline: "A busy day", paragraphs: ["One."] },
      below_radar: [{ headline: "Sponsor 9 Capital adds Target 9 Co", body: "x", found_via: "x", source: "x", source_url: null, confirmed: true }],
      deal_tracker: [deal(1, { featured: true }), deal(2)],
      fund_tracker: [{ fund_name: "Example Capital Fund II", firm: "Example Capital", amount_millions: 175, target_millions: 150, status: "final_close", strategy: "Buyout", source: "x", source_url: null } as never],
      people_moves: [art(1)], top_headlines: [art(2)], market_pulse: [art(3)], overheard: [item(1)], jobs: [item(2)],
      scoreboard: { window_days: 30, sponsors: [], banks: [], sectors: [], platforms: [{ platform: "Platform A", sponsor: "Sponsor A", n: 3 }] } as never,
      the_read: { title: "A long read", url: "https://example.com/r", source: "Example", take: "Worth it." },
    });
    const html = renderIssueEmail(busy, opts);
    // Below the Radar runs inside Deals, ranked with the rest.
    expect(headings(html)).toEqual(["The Lede", "Deals", "Funds and people", "Elsewhere", "The Read"]);
    expect(html).toContain("Sponsor 9 Capital adds Target 9 Co</b>");
    for (const l of ["Fund closes", "People", "Headlines", "Macro &amp; Credit", "Overheard", "Jobs"]) expect(html).toContain(`>${l}</span>`);
    // The platform table is on the web issue only; the email keeps Deals short.
    expect(html).not.toContain("Add-ons by platform");
    expect(html).not.toContain("Platform watch");
    const web = renderToStaticMarkup(createElement(IssueView, { content: busy as never, issueNumber: 30, date: new Date("2026-12-15T11:55:00Z") }));
    expect(web).toContain("Funds and people");
    expect(web).toContain("Elsewhere");
    expect(web).toContain("Add-ons by platform, last 30 days");
    expect(web).not.toContain("Platform watch");
    const page = issueMain({ issue_number: 30, subject: "s", sent_at: "2026-12-15T11:55:00Z", edition: "daily", content: busy });
    expect(page).toContain("<h2>Funds and people</h2><h3>Fund closes</h3>");
    expect(page).toContain("<h2>Elsewhere</h2>");
    expect(page).toContain("<h3>Macro &amp; credit</h3>");
  });

  it("a section alone keeps its own name: a quiet day reads as it did", () => {
    const art = { id: "a", title: "Rates", summary: "s", source: "x", source_url: null, why_it_matters: "w" } as never;
    const html = renderIssueEmail(issue({ deal_tracker: [deal(1)], market_pulse: [art] }), opts);
    expect(headings(html)).toEqual(["Deals", "Macro & Credit"]);
    expect(html).not.toMatch(/Elsewhere|Funds and people/);
  });

  it("Friday keeps the Scoreboard as its own section", () => {
    const sb = { window_days: 30, sponsors: [{ sponsor: "Sponsor A", n: 4 }], banks: [], sectors: [], platforms: [{ platform: "Platform A", sponsor: "Sponsor A", n: 3 }] } as never;
    const html = renderIssueEmail(issue({ edition: "weekly", deal_tracker: [deal(1)], scoreboard: sb }), opts);
    expect(headings(html)).toContain("The Scoreboard");
    expect(html).not.toContain("Add-ons by platform, last 30 days");
  });

  it("an issue with every optional section empty is still a whole letter", () => {
    const html = renderIssueEmail(emptyContent("daily"), opts);
    expect(shown(html)).toEqual([]);
    expect(html).not.toContain("The rundown");
    expect(html).toContain("The GP Pulse</h1>");
    expect(html).toContain("No. 30");
    expect(html).toContain("Forward this to a colleague.");
    expect(html).toContain("Closed a deal?");
    expect(html).toContain("https://thegppulse.com/tip?kind=closing");
    expect(html).toContain("https://thegppulse.com/?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=issue-");
    expect(html).toContain("#subscribe");
    expect(html).toContain("https://thegppulse.com/unsubscribe?token=t");
    expect(html).not.toMatch(/undefined|null|NaN/);
  });

  it("an issue with thirty deals picks five (eight on Friday), names the rest on a strip and links to all of them", () => {
    const types: DealRow["deal_type"][] = ["platform", "add-on", "exit", "growth", "add-on"];
    const sectors = ["Industrials", "Healthcare", "Business Services", "Consumer"];
    const thirty = Array.from({ length: 30 }, (_, i) => deal(i + 1, {
      deal_type: types[i % 5], sector: sectors[i % 4], platform: types[i % 5] === "add-on" ? `Platform ${i % 3}` : null,
      sponsor: types[i % 5] === "add-on" ? `Serial Sponsor ${i % 3}` : `Sponsor ${i + 1} Capital`,
      editor_take: "A take of ordinary length, about what the desk writes under a deal it has something to say about, give or take.",
    }));
    for (const edition of ["daily", "weekly"] as const) {
      const html = renderIssueEmail(issue({ edition, deal_tracker: thirty, editors_note: { headline: "Thirty deals", paragraphs: ["One.", "Two.", "Three."] } }), opts);
      expect(html.length).toBeLessThan(LIMIT);
      const picked = edition === "weekly" ? 8 : 5;
      expect(html.match(/<span class="m" style="color:[^"]+;">\d+\.<\/span>/g)).toHaveLength(picked);
      // The strip names up to twelve buyers per line and counts the rest; the web issue has them all.
      expect(html).toMatch(/Target 30 Co|and \d+ more/);
      expect(html).toContain(`30 ${edition === "weekly" ? "this week" : "today"} · ${picked} worth your time`);
      expect(html).toContain("Add-ons (");
      expect(html).toContain("Serial Sponsor 0 <span"); // one entry per sponsor, its add-ons after it
      expect(html).toContain(`All 30 deals ${edition === "weekly" ? "this week" : "today"}`);
      expect(html).toContain("Unsubscribe");
    }
  });

  it("a ledger too long for one email is cut to fit and points to the web, footer intact", () => {
    const many = Array.from({ length: 140 }, (_, i) => deal(i + 1, { editor_take: "A take of ordinary length, about what the desk writes under a deal it has something to say about." }));
    const html = renderIssueEmail(issue({ deal_tracker: many }), opts);
    expect(html.length).toBeLessThan(LIMIT);
    expect(html).toContain("140 today · 5 worth your time");
    expect(html).toContain("and 123 more"); // 135 not picked: the strip names twelve, then counts
    expect(html).toContain("https://thegppulse.com/unsubscribe?token=t");
  });

  it("carries the index strip, compact, and a tip address when one is set", () => {
    const html = renderIssueEmail(two, { ...(opts as object), tipEmail: "tips@example.com" } as never);
    expect(html).toContain("S&amp;P 500");
    expect(html).toContain("7,066");
    expect(html).toContain("mailto:tips@example.com");
  });

  it("prints no source, no 'found at' and no font that falls back badly; every image has alt text", () => {
    const c = issue({
      deal_tracker: [deal(1, { found_via: "Banker tombstone", below_radar: true })],
      fund_tracker: [{ firm: "Example Capital", fund_name: "Fund I", status: "final_close", strategy: "Buyout (per Form D)", target_millions: null, raised_millions: 100, fund_number: 1, headquarters: null, summary: null, source: "SEC Form D", source_url: null }],
      people_moves: [{ id: "1", title: "Jo Park", summary: "Promotion — Principal at Ridge Capital, previously Vice President. The title changed on the firm's team page; we found no announcement.", category: "people_moves", source: "Ridge Capital", source_url: null }],
      partners: [{ id: "11111111-1111-4111-8111-111111111111", advertiser: "Example Credit", placement: "presenting", headline: "h", body: "b", cta_text: null, cta_url: "https://example.com", logo_url: "https://example.com/logo.png" }],
    });
    const html = renderIssueEmail(c, opts);
    expect(html).not.toMatch(/Example Wire|tombstone|Form D|team page|no announcement|UNCONFIRMED|Draft only/i);
    expect(html).not.toMatch(/Courier|monospace|@font-face|fonts\.googleapis/i);
    const imgs = html.match(/<img\b[^>]*>/g) ?? [];
    expect(imgs.length).toBe(1);
    for (const img of imgs) expect(img).toMatch(/\salt="[^"]+"/);
    expect(html).toContain('content="light dark"');
    expect(html).toContain("prefers-color-scheme: dark");
  });
});

describe("the web issue page", () => {
  const c = issue({
    editors_note: { headline: "A two-deal day", paragraphs: ["One paragraph."] },
    deal_tracker: [deal(1, { featured: true }), deal(2, { deal_type: "add-on", platform: "Platform Two" })],
  });
  it("prints the same rundown and ledger as the email", () => {
    const html = renderToStaticMarkup(createElement(IssueView, { content: c as never, issueNumber: 30, date: new Date("2026-12-15T11:55:00Z") }));
    expect(html).toContain("2 deals today: 1 platform, 1 add-on.");
    expect(html).toContain("The Lede");
    expect(html).toContain("Platforms");
    expect(html).toContain("Add-ons");
    expect(html).not.toMatch(/Exits|Fund closes|People|Platform watch|Example Wire/);
    expect(html).toContain("Closed a deal?");
  });
  it("renders with every optional section empty", () => {
    const html = renderToStaticMarkup(createElement(IssueView, { content: emptyContent("daily") as never, issueNumber: 30, date: new Date("2026-12-15T11:55:00Z") }));
    expect(html).toContain("The GP Pulse");
    expect(html).not.toMatch(/Deals|The rundown|The Lede/);
  });
  it("the server-rendered copy groups the deals the same way and names no source", () => {
    const html = issueMain({ issue_number: 30, subject: "s", sent_at: "2026-12-15T11:55:00Z", edition: "daily", content: c });
    expect(html).toContain("<h3>Platforms and new investments (1)</h3>");
    expect(html).toContain("<h3>Add-ons (1)</h3>");
    expect(html).not.toMatch(/Exits|Source:|Example Wire|Fund closes/);
  });
});
