import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { cleanDeals, document_, proofCounts, proofLine, signupBox, signupClient, sourceLabel, forwardBlock, _resetProof } from "../../api/_lib/core.js";
import { render, PUBLIC_PATHS } from "../../api/_lib/pages.js";
import { dealHeadline, dealIdFromSlug, dealPage, dealPath, hubPage, monthPage, periods, sectorPage, statePage, trackerEntries, weekOf, weekPage } from "../../api/_lib/tracker.js";
import { sitemapIndex, sitemapPart, firmEntries, PARTS } from "../../api/sitemap.js";
import { dealFeedJson, dealFeedXml, feedJson } from "../../api/feed.js";
import { llmsTxt } from "../../api/llms.js";
import { campaignTag, sourceWithCampaign } from "@/lib/attribution";

const SHELL = readFileSync("index.html", "utf8");
const NOW = new Date("2026-12-14T23:30:00Z"); // 5:30pm Central, Monday

const row = (n: number, o: Record<string, unknown>) => ({
  id: `${String(n).padStart(8, "a")}-0000-4000-8000-000000000000`, hidden: false, duplicate_of: null, date_known: true,
  created_at: `${o.announced_on}T15:00:00Z`, first_seen_on: o.announced_on, updated_at: `${o.announced_on}T15:00:00Z`, source: "PR Newswire — M&A", source_url: `https://www.prnewswire.com/r/${n}`, ...o,
});
const RAW = [
  row(1, { sponsor: "ETL Fund", target: "Scarborough Company, Inc.", deal_type: "platform", sector: "Industrials", sub_sector: "Fabric labels and patches", hq_state: "TX", announced_on: "2026-12-11", created_at: "2026-12-14T15:00:00Z", first_seen_on: "2026-12-14", summary: "ETL Fund acquired Scarborough Company, a Dallas-area supplier of fabric labels.", advisors: "Viking M&A", editor_take: "A founder sale after 48 years." }),
  row(2, { sponsor: "Incline Equity Partners", target: "Armitage Advisors", platform: "VMG Health", deal_type: "add-on", sector: "Healthcare", hq_state: "IL", announced_on: "2026-12-10", date_known: false, summary: "VMG Health acquired Armitage Advisors." }),
  row(3, { sponsor: "Kingswood Capital Management", target: "Twin Rivers Foods", platform: "Soulshine Farms", deal_type: "add-on", sector: "Consumer", hq_state: "AR", announced_on: "2026-12-10", date_known: false, created_at: "2026-12-14T16:00:00Z", first_seen_on: "2026-12-14", summary: "Kingswood combined Twin Rivers Foods with Soulshine Farms." }),
  row(4, { sponsor: "Peak Rock; Garnett Station", target: "Action <b>Industries</b>", deal_type: "platform", sector: "Industrials", hq_state: "TX", announced_on: "2026-12-09", enterprise_value_millions: 120, ebitda_millions: 15, ev_ebitda_multiple: 8, summary: "Peak Rock bought Action Industries, a garage door parts distributor.", source: "Google News — LMM deal sweep", source_url: "https://news.google.com/rss/articles/x" }),
  row(5, { sponsor: "May River Capital", target: "Parameter", deal_type: "exit", sector: "Industrials", hq_state: "TX", announced_on: "2026-12-02", summary: "Parameter was sold to Acuity." }),
  row(6, { sponsor: "ETL Fund", target: "Second Label Co", deal_type: "add-on", sector: "Industrials", hq_state: "OK", announced_on: "2026-11-20", summary: null }),
  row(7, { sponsor: "Quiet Partners", target: "Hidden Find", deal_type: "platform", sector: "Other", announced_on: "2026-12-08", below_radar: true, summary: "Quiet Partners bought Hidden Find.", source: "Quiet Partners", source_url: "https://quiet.example/portfolio" }),
  row(8, { sponsor: "Gone Capital", target: "Hidden Co", deal_type: "platform", sector: "Industrials", announced_on: "2026-12-08", hidden: true, summary: "x" }),
];
const DEALS = cleanDeals(RAW);
const PROOF = proofCounts(DEALS, NOW);
const jsonld = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const html = (page: unknown) => document_(SHELL, page as never);

describe("a page per deal", () => {
  const d = DEALS[0];
  it("has a stable address ending in the deal's id, and the id reads back out of it", () => {
    expect(dealPath(d)).toBe("/deals/etl-fund-scarborough-company-inc-aaaaaaa1");
    expect(dealIdFromSlug("etl-fund-scarborough-company-inc-aaaaaaa1")).toBe("aaaaaaa1");
    expect(dealIdFromSlug("roundups")).toBeNull();
    expect(dealPath({ id: "7", sponsor: "A", target: "B" })).toBeNull();
  });
  it("words each type of deal, and does not pick a side on an exit", () => {
    expect(dealHeadline(d)).toBe("ETL Fund acquires Scarborough Company, Inc.");
    expect(dealHeadline(DEALS[1])).toBe("VMG Health (Incline Equity Partners) acquires Armitage Advisors");
    expect(dealHeadline(DEALS[4])).toBe("Parameter: exit involving May River Capital");
    expect(dealHeadline(DEALS[3])).toContain("Peak Rock and Garnett Station acquires");
  });
  it("prints buyer, target, type, date, sector and state, linked to the sponsor, the issue and the roundup", () => {
    const page = dealPage(d, { issues: [{ slug: "2026-12-14-29", issue_number: 29, sent_at: "2026-12-14T11:55:00Z" }], others: DEALS, proof: PROOF })!;
    const out = html(page);
    expect(page.title.length).toBeLessThanOrEqual(70);
    expect(out).toContain('<link rel="canonical" href="https://thegppulse.com/deals/etl-fund-scarborough-company-inc-aaaaaaa1">');
    expect(out).toContain("<h1>ETL Fund acquires Scarborough Company, Inc.</h1>");
    expect(out).toContain('<a href="/sponsors/etl-fund">ETL Fund</a>');
    expect(out).toContain('<a href="/archive/2026-12-14-29">Issue #29, December 14, 2026</a>');
    expect(out).toContain('<a href="/deals/sector/industrials">Industrials</a>');
    expect(out).toContain('<a href="/deals/state/tx">Texas</a>');
    expect(out).toContain('href="/deals/week/2026-12-07"');
    expect(out).toContain("December 11, 2026");
    expect(out).toContain("Viking M&amp;A");
    expect(out).toContain("More from ETL Fund");
    expect(out).toContain("No enterprise value or multiple was disclosed");
    const [article, crumbs] = jsonld(out);
    expect(article["@type"]).toBe("NewsArticle");
    expect(article.datePublished).toBe("2026-12-11T12:00:00Z");
    expect(article.about.map((a: { name: string }) => a.name)).toEqual(["ETL Fund", "Scarborough Company, Inc."]);
    expect(crumbs["@type"]).toBe("BreadcrumbList");
  });
  it("is the server's HTML alone: no app script, never hidden, with a working form", () => {
    const out = html(dealPage(d, { proof: PROOF }));
    expect(out).not.toContain('src="/src/main.tsx"');
    expect(out).not.toContain(".js #ssr{display:none}");
    expect(out).toMatch(/<form data-sub="deal" action="\/#subscribe" method="get"><input type="email" name="email" required/);
    expect(out).toContain("2 deals added to the tracker today, 5 in the last 7 days.");
  });
  it("escapes names, prints only disclosed figures, and keeps feed names and how a deal was found off the page", () => {
    const out = html(dealPage(DEALS[3], {}));
    expect(out).toContain("Action &lt;b&gt;Industries&lt;/b&gt;");
    expect(out).not.toContain("<b>Industries</b>");
    expect(out).toContain("<dt>EV/EBITDA</dt><dd>8.0x</dd>");
    expect(out).not.toContain("deal sweep");
    expect(out).toContain(">News report</a>");
    const quiet = html(dealPage(DEALS.find((x) => x.target === "Hidden Find"), {}));
    expect(quiet).toContain("<dt>Reported by</dt><dd>The GP Pulse</dd>");
    expect(quiet).not.toContain("quiet.example");
    expect(quiet).not.toMatch(/portfolio page|tombstone|found on/i);
    const noted = html(dealPage({ ...DEALS[0], editor_take: "Scarborough is named on 15 banker tombstones in our archive." }, {}));
    expect(noted).not.toMatch(/tombstone|Our read/);
    expect(html(dealPage(DEALS[0], {}))).toContain("<em>Our read:</em> A founder sale after 48 years.");
  });
  it("says so when the date is not known, and is not indexed without a summary", () => {
    expect(html(dealPage(DEALS[1], {}))).toContain("<dt>Announced</dt><dd>Date not stated</dd>");
    // Marked unknown, but dated four days before the row was made: someone entered that date.
    expect(DEALS[2].date).toBe("2026-12-10");
    expect(html(dealPage(DEALS[2], {}))).toContain("<dt>Announced</dt><dd>December 10, 2026</dd>");
    expect(dealPage(DEALS.find((x) => x.target === "Second Label Co"), {})!.robots).toContain("noindex");
    expect(dealPage(d, {})!.robots).toBeUndefined();
  });
});

describe("roundups, sectors and states", () => {
  it("weeks start on Monday", () => {
    expect(weekOf("2026-12-14")).toBe("2026-12-14");
    expect(weekOf("2026-12-13")).toBe("2026-12-07");
    expect(weekOf("2026-12-11")).toBe("2026-12-07");
    expect(weekOf("nope")).toBeNull();
  });
  it("a weekly roundup counts and groups that week's deals and nothing else", () => {
    const page = weekPage("2026-12-07", DEALS, "2026-12-14", PROOF)!;
    const out = html(page);
    expect(page.title).toBe("Lower Middle Market PE Deals: Week of Dec 7, 2026 | The GP Pulse");
    expect(page.title.length).toBeLessThanOrEqual(70);
    expect(out).toContain("<strong>5 deals</strong> in the tracker: 3 platforms and new investments, 2 add-ons.");
    expect(out).toContain("<h2>Platforms and new investments (3)</h2>");
    expect(out).toContain("<h2>Add-ons (2)</h2>");
    expect(out).not.toContain("Parameter");
    expect(out).not.toContain("Hidden Co");
    expect(out).toContain('<a href="/deals/etl-fund-scarborough-company-inc-aaaaaaa1">Scarborough Company, Inc.</a>');
    expect(out).toContain('<form data-sub="roundup"');
    expect(out).toContain('href="/deals/month/2026-12"');
    const list = jsonld(out).find((j) => j["@type"] === "ItemList");
    expect(list.numberOfItems).toBe(5);
    expect(list.itemListElement[0].url).toMatch(/^https:\/\/thegppulse\.com\/deals\//);
    expect(page.robots).toBeUndefined();
  });
  it("the week in progress says so; a week with one deal is not indexed; a week with none is a 404", () => {
    expect(html(weekPage("2026-12-07", DEALS, "2026-12-10", PROOF))).toContain("so far");
    expect(weekPage("2026-11-30", DEALS, "2026-12-14", PROOF)!.robots).toContain("noindex");
    expect(weekPage("2026-10-05", DEALS, "2026-12-14", PROOF)).toBeNull();
    expect(weekPage("2026-12-08", DEALS, "2026-12-14", PROOF)).toBeNull(); // not a Monday
  });
  it("a monthly roundup links its weeks", () => {
    const out = html(monthPage("2026-12", DEALS, "2026-12-14", PROOF));
    expect(out).toContain("Lower middle market private equity deals, December 2026");
    expect(out).toContain("<strong>6 deals</strong> so far");
    expect(out).toContain('<a href="/deals/week/2026-12-07">');
    expect(monthPage("2026-13", DEALS, "2026-12-14", PROOF)).toBeNull();
  });
  it("sector and state pages list their deals and the sponsors behind them", () => {
    const s = sectorPage("industrials", DEALS, PROOF)!;
    expect(s.path).toBe("/deals/sector/industrials");
    expect(html(s)).toContain("<strong>4 deals</strong> in Industrials");
    expect(html(s)).toContain('<a href="/sponsors/etl-fund">ETL Fund</a> <span class="m">2 deals</span>');
    expect(sectorPage("other", DEALS, PROOF)).toBeNull();
    const t = statePage("tx", DEALS, PROOF)!;
    expect(t.title).toBe("Texas Private Equity Deals: Lower Middle Market | The GP Pulse");
    expect(html(t)).toContain("<strong>3 deals</strong> for companies based in Texas");
    expect(statePage("zz", DEALS, PROOF)).toBeNull();
    expect(statePage("ca", DEALS, PROOF)).toBeNull();
    expect(statePage("ok", DEALS, PROOF)!.robots).toContain("noindex");
  });
  it("the hub links every week, month, sector and state that has deals", () => {
    const out = html(hubPage(DEALS, "2026-12-14", PROOF, "t"));
    for (const href of ["/deals/week/2026-12-07", "/deals/month/2026-11", "/deals/sector/healthcare", "/deals/state/il", "/deals/feed.xml"]) expect(out).toContain(`href="${href}"`);
    expect(periods(DEALS, weekOf).map((p) => p.key)).toEqual(["2026-12-07", "2026-11-30", "2026-11-16"]);
  });
});

describe("the signup box", () => {
  it("counts today and the last seven days on the day a deal entered the tracker, Central time", () => {
    expect(PROOF).toEqual({ today: 2, week: 5 });
    expect(proofLine(PROOF)).toBe("2 deals added to the tracker today, 5 in the last 7 days.");
    expect(proofLine({ today: 0, week: 1 })).toBe("1 deal added to the tracker in the last 7 days.");
    expect(proofLine({ today: 0, week: 0 })).toBe("");
    expect(proofLine(null)).toBe("");
    // 11:30pm Central on the 14th is already the 15th in UTC; the count stays on the 14th.
    expect(proofCounts(DEALS, new Date("2026-12-15T05:30:00Z")).today).toBe(2);
  });
  it("prints no number when there is none", () => {
    expect(signupBox({ source: "deal" })).not.toMatch(/\d+ deals? added/);
    expect(signupBox({ source: 'x"><script>' })).not.toContain("<script>");
  });
  it("the forward block mails the page's own address", () => {
    const f = forwardBlock("/deals/week/2026-12-07", "Deals & more");
    expect(f).toContain("mailto:?subject=Deals%20%26%20more");
    expect(f).toContain(encodeURIComponent("https://thegppulse.com/deals/week/2026-12-07"));
    expect(f).toContain("utm_source%3Dforward");
  });
  it("feed names are never shown as a source", () => {
    expect(sourceLabel({ source: "PR Newswire — M&A", source_url: "https://www.prnewswire.com/x" })).toBe("PR Newswire");
    expect(sourceLabel({ source: "Google News — LMM deal sweep", source_url: "https://news.google.com/rss/x" })).toBe("News report");
    expect(sourceLabel({ source: "Bing News — x", source_url: "https://www.citybiz.co/a" })).toBe("citybiz.co");
    expect(sourceLabel({ source: "GlobeNewswire — Mergers and Acquisitions (27)" })).toBe("GlobeNewswire");
  });

  // The script printed into each page, run here against a stand-in for the browser.
  function browser(search: string, answer: () => Promise<unknown>) {
    const store = new Map<string, string>();
    document.body.innerHTML = signupBox({ source: "roundup" });
    const fetch = vi.fn(answer);
    const win = { document, URLSearchParams, location: { search, href: "" }, fetch, sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } };
    signupClient("https://db.example", "public-key", win as never);
    const form = document.querySelector("form")!;
    (form.querySelector("input") as HTMLInputElement).value = " Reader@Firm.com ";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    return { fetch, win, store };
  }
  const ok = (body: unknown) => async () => ({ ok: true, json: async () => body });

  it("sends the signup with the form's name, the campaign and the referral code, as the app's form does", async () => {
    const { fetch, store } = browser("?utm_source=LinkedIn&utm_campaign=Deal Math 03&ref=AbC123", ok({ message: "Subscriber added", subscriber: { referral_code: "NEW777" } }));
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, { body: string; headers: Record<string, string> }];
    expect(url).toBe("https://db.example/functions/v1/manage-subscribers");
    expect(init.headers.apikey).toBe("public-key");
    const tag = campaignTag("?utm_source=LinkedIn&utm_campaign=Deal Math 03");
    expect(JSON.parse(init.body)).toEqual({ action: "add", email: "reader@firm.com", referral_code: "AbC123", source: sourceWithCampaign("roundup", tag) });
    expect(store.get("gpp_campaign")).toBe(tag);
    expect(store.get("gpp_ref")).toBe("AbC123");
    await vi.waitFor(() => expect(document.body.textContent).toContain("You're in."));
    expect(document.body.textContent).toContain("https://thegppulse.com/?ref=NEW777");
    expect(document.querySelector("form")).toBeNull();
  });
  it("an untagged visit is stored under the form's name alone", () => {
    const { fetch } = browser("", ok({ message: "Subscriber already exists", subscriber: {} }));
    const init = (fetch.mock.calls[0] as unknown as [string, { body: string }])[1];
    expect(JSON.parse(init.body)).toEqual({ action: "add", email: "reader@firm.com", source: "roundup" });
  });
  it("if the request fails, the reader is handed to the home page form with the address filled in", async () => {
    const { win } = browser("", async () => { throw new Error("down"); });
    await vi.waitFor(() => expect(win.location.href).toBe("/?email=reader%40firm.com#subscribe"));
  });
});

describe("routes", () => {
  beforeEach(() => {
    _resetProof();
    vi.stubEnv("VITE_SUPABASE_URL", "https://db.example");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "k");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const u = decodeURIComponent(String(url));
      let body: unknown = [];
      if (u.includes("/deals?")) body = u.includes("id=gte.") ? RAW.filter((r) => u.includes(`id=gte.${r.id.slice(0, 8)}-`)) : RAW.filter((r) => !r.hidden);
      else if (u.includes("/newsletters?")) body = u.includes("content=cs.") ? (u.includes("Scarborough") ? [{ id: "i", slug: "2026-12-14-29", issue_number: 29, sent_at: "2026-12-14T11:55:00Z", subject: "s" }] : []) : [{ id: "i", slug: "2026-12-14-29", issue_number: 29, sent_at: "2026-12-14T11:55:00Z", updated_at: "2026-12-14T11:55:00Z", subject: "ETL Fund buys Scarborough", preheader: "p", edition: "daily", content: { deal_tracker: [{ sponsor: "ETL Fund", target: "Scarborough Company, Inc.", deal_type: "platform" }] } }];
      return { ok: true, json: async () => body, text: async () => "" } as Response;
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("a deal address renders the deal with the issue that carried it; a wrong id is a 404", async () => {
    const hit = await render("/deals/anything-at-all-aaaaaaa1");
    expect(hit.status).toBe(200);
    expect(hit.page.path).toBe("/deals/etl-fund-scarborough-company-inc-aaaaaaa1"); // the canonical address, whatever was typed
    expect(hit.page.main).toContain("Issue #29");
    expect((await render("/deals/no-such-deal-bbbbbbbb")).status).toBe(404);
    expect((await render("/deals/hidden-co-aaaaaaa8")).status).toBe(404);
    expect((await render("/deals/anything-here")).status).toBe(404);
  });
  it("roundup, sector, state, hub and sample pages render; unknown ones are 404s", async () => {
    for (const p of ["/deals/week/2026-12-07", "/deals/month/2026-12", "/deals/sector/industrials", "/deals/state/tx", "/deals/roundups", "/sample"]) {
      const { status, page } = await render(p);
      expect(status, p).toBe(200);
      expect(page.static, p).toBe(true);
      expect(document_(SHELL, page), p).toContain("<form data-sub=");
    }
    for (const p of ["/deals/week/2026-01-05", "/deals/sector/nope", "/deals/state/zz", "/deals/month/1999-01"]) expect((await render(p)).status, p).toBe(404);
    expect(PUBLIC_PATHS).toContain("/deals/roundups");
    expect((await render("/sample")).page.robots).toContain("noindex");
  });
  it("issue, sponsor, deals and home pages carry a form and the day's count in the server HTML", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    try {
      for (const p of ["/archive/2026-12-14-29", "/sponsors/etl-fund", "/deals", "/"]) {
        const out = document_(SHELL, (await render(p)).page);
        expect(out, p).toMatch(/<main>[\s\S]*<form data-sub="[a-z-]+" action="\/#subscribe"[\s\S]*<\/main>/);
        expect(out, p).toContain("2 deals added to the tracker today");
        expect(out, p).toContain('src="/src/main.tsx"'); // the app still takes over on these
      }
      const home = document_(SHELL, (await render("/")).page);
      expect(home).toContain('href="/deals/week/2026-12-14"');
      expect(home).toContain('href="/deals/etl-fund-scarborough-company-inc-aaaaaaa1"');
      expect(document_(SHELL, (await render("/archive/2026-12-14-29")).page)).toContain("Forward this.");
    } finally { vi.useRealTimers(); }
  });
  it("with the database unreachable, tracker pages say they are loading and are not indexed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    for (const p of ["/sample", "/deals/roundups", "/deals/week/2026-12-07", "/deals/sector/industrials", "/deals/x-aaaaaaa1"]) {
      const { status, page } = await render(p);
      expect(status, p).toBe(200);
      expect(page.robots, p).toContain("noindex");
      const out = document_(SHELL, page);
      expect(out, p).not.toMatch(/<main>undefined|comundefined|<title><\/title>/);
      expect(out, p).toContain("<title>The GP Pulse</title>");
      expect(out, p).not.toContain('src="/src/main.tsx"'); // the app has no screen for these addresses
    }
  });
  it("vercel.json sends the feeds and sitemap parts to their functions before the catch-all", () => {
    const v = JSON.parse(readFileSync("vercel.json", "utf8"));
    const dest = (s: string) => v.rewrites.find((r: { source: string }) => r.source === s)?.destination;
    expect(dest("/feed.json")).toBe("/api/feed?format=json");
    expect(dest("/deals/feed.xml")).toBe("/api/feed?kind=deals");
    expect(dest("/deals/feed.json")).toBe("/api/feed?kind=deals&format=json");
    expect(dest("/sitemap-(pages|issues|sponsors|deals|all).xml")).toBe("/api/sitemap?part=$1");
    const sources = v.rewrites.map((r: { source: string }) => r.source);
    expect(sources.indexOf("/deals/feed.xml")).toBeLessThan(sources.indexOf("/(.*)"));
  });
});

describe("sitemap index, feeds and llms.txt", () => {
  const issues = [{ id: "i", slug: "2026-12-14-29", issue_number: 29, subject: "ETL Fund buys Scarborough & more", preheader: "p", sent_at: "2026-12-14T11:55:00Z", updated_at: "2026-12-14T12:00:00Z", content: { editors_note: { headline: "h", paragraphs: ["one"] } } }];
  const data = { issues, firms: firmEntries(DEALS), tracker: trackerEntries(DEALS), today: "2026-12-14" };

  it("the index lists each part with the day it last changed", () => {
    const xml = sitemapIndex(data);
    expect(xml).toContain("<sitemapindex");
    for (const p of PARTS) expect(xml).toContain(`<loc>https://thegppulse.com/sitemap-${p}.xml</loc><lastmod>2026-12-`);
  });
  it("parts carry lastmod, list only pages we ask to be indexed, and an unknown part is nothing", () => {
    const deals = sitemapPart("deals", data)!;
    expect(deals).toContain("<loc>https://thegppulse.com/deals/etl-fund-scarborough-company-inc-aaaaaaa1</loc><lastmod>2026-12-11</lastmod>");
    expect(deals).not.toContain("second-label-co"); // no summary: noindex
    expect(deals).not.toContain("hidden-co");
    const pages = sitemapPart("pages", data)!;
    expect(pages).toContain("<loc>https://thegppulse.com/deals/week/2026-12-07</loc><lastmod>2026-12-11</lastmod>");
    expect(pages).toContain("<loc>https://thegppulse.com/deals/sector/industrials</loc>");
    expect(pages).toContain("<loc>https://thegppulse.com/deals/state/tx</loc>");
    expect(pages).not.toContain("/deals/week/2026-11-30"); // one deal: noindex
    expect(pages).not.toContain("/sample");
    expect(sitemapPart("issues", data)).toContain("<loc>https://thegppulse.com/archive/2026-12-14-29</loc><lastmod>2026-12-14</lastmod>");
    expect(sitemapPart("sponsors", data)).toContain("/sponsors/etl-fund");
    expect(sitemapPart("nope", data)).toBeNull();
  });
  it("the deal feeds link each deal's page, as RSS and as JSON", () => {
    const xml = dealFeedXml(DEALS);
    expect(xml).toContain("<title>ETL Fund acquires Scarborough Company, Inc.</title>");
    expect(xml).toContain("<link>https://thegppulse.com/deals/etl-fund-scarborough-company-inc-aaaaaaa1</link>");
    expect(xml).not.toMatch(/<b>Industries/);
    expect(new DOMParser().parseFromString(xml, "application/xml").querySelector("parsererror")).toBeNull();
    const j = JSON.parse(dealFeedJson(DEALS));
    expect(j.version).toBe("https://jsonfeed.org/version/1.1");
    expect(j.items).toHaveLength(7);
    expect(j.items[0]._deal.sponsor).toBeTruthy();
    expect(j.items.every((i: { url: string }) => i.url.startsWith("https://thegppulse.com/deals/"))).toBe(true);
  });
  it("the issue feed has a JSON form", () => {
    const j = JSON.parse(feedJson(issues));
    expect(j.feed_url).toBe("https://thegppulse.com/feed.json");
    expect(j.items[0]).toMatchObject({ url: "https://thegppulse.com/archive/2026-12-14-29", title: "ETL Fund buys Scarborough & more", date_published: "2026-12-14T11:55:00.000Z" });
  });
  it("llms.txt describes the tracker and links the roundups, sectors, states and feeds", () => {
    const t = llmsTxt(issues, DEALS);
    expect(t).toContain("## Deal tracker");
    expect(t).toContain("It holds 7 deals at present.");
    expect(t).toContain("(https://thegppulse.com/deals/week/2026-12-07): 5 deals");
    expect(t).toContain("(https://thegppulse.com/deals/month/2026-12): 6 deals");
    expect(t).toContain("[Industrials](https://thegppulse.com/deals/sector/industrials): 4 deals");
    expect(t).toContain("[Texas](https://thegppulse.com/deals/state/tx): 3 deals");
    expect(t).toContain("https://thegppulse.com/deals/feed.json");
    expect(llmsTxt(issues)).not.toContain("## Deal tracker");
  });
});

describe("nothing on a generated page says who is behind the letter or how a deal was found", () => {
  it("copy and generators are clean", () => {
    expect(readFileSync("api/_lib/copy.js", "utf8")).not.toMatch(/tombstone|portfolio page|found on the firm/i);
    expect(readFileSync("api/_lib/pages.js", "utf8")).not.toMatch(/found on the firm/i);
  });
});
