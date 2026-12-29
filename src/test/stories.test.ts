import { describe, expect, it } from "vitest";
import { emptyContent, type DealRow, type NewsletterContentV2, type StoryRef } from "../../supabase/functions/_shared/content.ts";
import { renderIssueEmail } from "../../supabase/functions/_shared/email.ts";
import { storyPath } from "../../supabase/functions/_shared/stories.ts";
import { issueMain } from "../../api/_lib/pages.js";
import { dealPage, dealPath, storyOf } from "../../api/_lib/tracker.js";

// A deal's full write-up lives on the deal's page; the email prints the short version and links there.

const opts = {
  siteUrl: "https://thegppulse.com", issueNumber: 40, issueDate: new Date("2026-12-28T11:55:00Z"), subject: "s", preheader: "p",
  webUrl: "https://thegppulse.com/archive/x", preferencesUrl: "https://thegppulse.com/preferences?token=t", unsubscribeUrl: "https://thegppulse.com/unsubscribe?token=t",
  postalAddress: "The GP Pulse · thegppulse.com", editorName: "The GP Pulse", editorTitle: "", referralCount: 0, referralUrl: "https://thegppulse.com/?ref=", firstName: null,
} as never;

const ID = "5930d864-133b-474a-9374-9ad59c08fd0a";
const row = { id: ID, sponsor: "Calder Ridge Partners", target: "Harlow Fastener Supply", platform: "Meridian Industrial", deal_type: "add-on", sector: "Industrials", hq_state: "TX", date: "2026-12-18", summary: "Meridian Industrial acquired Harlow Fastener Supply." };
const ref: StoryRef = {
  id: ID, path: "/deals/calder-ridge-partners-harlow-fastener-supply-5930d864",
  headline: "Meridian Industrial buys Harlow, a Texas fastener distributor",
  brief: "Meridian Industrial, owned by Calder Ridge Partners, bought Harlow Fastener Supply, an Odessa, Texas, distributor of fasteners and gaskets. It is Meridian's 26th add-on since 2021.",
};
const deal = (i: number, over: Partial<DealRow> = {}): DealRow => ({
  sponsor: `Sponsor ${i} Capital`, target: `Target ${i} Co`, deal_type: "platform", sector: "Industrials",
  enterprise_value_millions: null, ebitda_millions: null, ev_ebitda_multiple: null, figures_disclosed: false,
  summary: `Sponsor ${i} Capital acquired Target ${i} Co, a distributor of replacement parts.`, source: "Example Wire", source_url: `https://example.com/${i}`, ...over,
});
const issue = (over: Partial<NewsletterContentV2>): NewsletterContentV2 => ({ ...emptyContent("daily"), ...over });

describe("where a story lives", () => {
  it("the desk and the site agree on a deal's address", () => {
    for (const d of [
      row,
      { id: ID, sponsor: "Altas Partners; Leonard Green & Partners", target: "Cache Valley Fire Protection" },
      { id: ID, sponsor: "Bertram Capital Management", target: "Barnhart Bolt & Special Fasteners" },
      { id: ID, sponsor: "Fonds de solidarité FTQ", target: "adviso" },
      { id: ID, sponsor: "A Very Long Sponsor Name Capital Partners Management Holdings", target: "A Target With A Name Long Enough To Be Cut Off, Inc." },
    ]) expect(storyPath(d)).toBe(dealPath(d));
    expect(storyPath({ id: "7", sponsor: "A", target: "B" })).toBeNull();
  });
});

describe("the deal page with a story", () => {
  const story = {
    headline: ref.headline, dek: "The deal is the 26th add-on for Meridian since Calder Ridge Partners bought it in 2021.", brief: ref.brief,
    body: ["First paragraph, the news.", "Second paragraph, why it matters.", "Third, the terms.", "Fourth, the company.", "Fifth, the buyer.", "Sixth, what is next."],
    created_at: "2026-12-27T23:40:00Z", updated_at: "2026-12-27T23:40:00Z",
  };
  it("is an article: headline, dek, the story, then the facts", () => {
    const p = dealPage(row, { story })!;
    expect(p.path).toBe(ref.path);
    expect(p.title).toBe(ref.headline); // over 70 characters with the site name, so it runs alone
    expect(p.main).toContain(`<h1>${ref.headline}</h1>`);
    expect(p.main).toContain(`<p class="dek">${story.dek}</p>`);
    expect(p.main).toContain("The GP Pulse · December 27, 2026");
    for (const para of story.body) expect(p.main).toContain(`<p>${para}</p>`);
    // The story comes before the facts, and the signup box sits after the third paragraph.
    expect(p.main.indexOf("First paragraph")).toBeLessThan(p.main.indexOf("The deal at a glance"));
    expect(p.main.indexOf("Third, the terms.")).toBeLessThan(p.main.indexOf('class="sub"'));
    expect(p.main.indexOf('class="sub"')).toBeLessThan(p.main.indexOf("Fourth, the company."));
    // The tracker's one-line summary and the "not disclosed" note belong to the page without a story.
    expect(p.main).not.toContain("Meridian Industrial acquired Harlow Fastener Supply.");
    expect(p.main).not.toContain("We do not estimate");
    expect(p.robots).toBeUndefined();
    const article = p.jsonld[0] as Record<string, unknown>;
    expect(article.headline).toBe(ref.headline);
    expect(article.articleBody).toContain("Second paragraph, why it matters.");
    expect(article.datePublished).toBe("2026-12-27T12:00:00Z");
  });
  it("is the tracker's record when there is no story, as before", () => {
    const p = dealPage(row, {})!;
    expect(p.main).toContain("Meridian Industrial acquired Harlow Fastener Supply.");
    expect(p.main).toContain("We do not estimate");
    expect(p.main).not.toContain("The deal at a glance");
    expect(storyOf({ headline: "x", body: ["only one paragraph"] })).toBeNull();
    expect(storyOf(null)).toBeNull();
  });
});

describe("the email with stories", () => {
  const c = issue({
    editors_note: { headline: "A lead about deal one", paragraphs: ["One paragraph about the lead deal."] },
    deal_tracker: [
      deal(1, { featured: true, story: { ...ref, id: "aaaaaaa1-0000-0000-0000-000000000000", path: "/deals/sponsor-1-capital-target-1-co-aaaaaaa1", headline: "Sponsor 1 buys Target 1" } }),
      deal(2, { enterprise_value_millions: 80 }),
      { ...deal(3), sponsor: row.sponsor, target: row.target, platform: row.platform, deal_type: "add-on", hq_state: "TX", story: ref },
      deal(4),
    ],
  });
  const html = renderIssueEmail(c, opts);
  it("prints the story's headline and short version, and links to the page", () => {
    expect(html).toContain(`href="https://thegppulse.com${ref.path}?utm_source=newsletter`);
    expect(html).toContain(ref.headline);
    expect(html).toContain("It is Meridian&#39;s 26th add-on since 2021.");
    // Headline link and "Read the full story" under it.
    expect(html.split(`href="https://thegppulse.com${ref.path}?utm_source=newsletter`).length - 1).toBe(2);
    expect(html).toContain(">Read the full story</a>");
  });
  it("links the Lede to the lead deal's story", () => {
    const lede = html.slice(html.indexOf("A lead about deal one"), html.indexOf(">Deals<"));
    expect(lede).toContain('href="https://thegppulse.com/deals/sponsor-1-capital-target-1-co-aaaaaaa1?utm_source=newsletter');
    expect(lede).toContain("Read the full story");
  });
  it("leaves a deal without a story exactly as it was", () => {
    expect(html).toContain("<b>Sponsor 2 Capital buys</b> ");
    expect(html).toContain("<b>Sponsor 4 Capital buys</b> ");
    const plain = renderIssueEmail(issue({ ...c, deal_tracker: c.deal_tracker.map(({ story: _s, ...d }) => d) }), opts);
    expect(plain).not.toContain("Read the full story");
    expect(plain).toContain("<b>Meridian Industrial (Calder Ridge Partners) adds</b> ");
  });
  it("ignores a story reference that is not an address on our own site", () => {
    const bad = renderIssueEmail(issue({ ...c, deal_tracker: [deal(1, { featured: true }), deal(2, { story: { ...ref, path: "https://example.com/x" } })] }), opts);
    expect(bad).not.toContain("Read the full story");
    expect(bad).not.toContain("example.com/x");
  });
  it("the web issue prints the short version with the link too", () => {
    const main = issueMain({ id: "n", issue_number: 40, subject: "s", preheader: null, sent_at: "2026-12-28T11:55:00Z", content: c, slug: "x" });
    expect(main).toContain(`<a href="${ref.path}">Read the full story</a>`);
  });
});

describe("what keeps the email short enough to carry the stories", () => {
  const fund = (firm: string, fund_name: string, raised: number | null, status = "first_close", source = "SEC Form D") => ({ firm, fund_name, status, strategy: null, target_millions: null, raised_millions: raised, fund_number: null, headquarters: null, summary: null, source, source_url: null }) as never;
  it("prints the fund raises worth a line and sends the rest to the fund page", async () => {
    const { emailFunds } = await import("../../supabase/functions/_shared/layout.ts");
    const list = [
      fund("Third Harbor Partners", "debut buyout fund", 750, "oversubscribed", "PE Hub"), fund("Third Harbor Partners", "Inaugural fund", 750, "final_close", "Wire"),
      fund("TowerBrook Investors VII , I.", "TowerBrook Investors VII , I.", 3452), fund("GIP BLK Offshore RN Issuer", "GIP BLK Offshore RN Issuer", null),
      fund("Atreides Lookfar Fund, LLC - Series", "Fund 6", null), fund("M37 DB Offshore", "Fund II", 1), fund("Alliance Consumer", "Fund VI", 122),
      ...Array.from({ length: 20 }, (_v, i) => fund(`Sponsor ${i} Capital`, `Fund ${i}`, 100 + i)),
    ];
    const { shown, more } = emailFunds(list);
    expect(shown).toHaveLength(10);
    expect(shown[0].firm).toBe("Third Harbor Partners"); // closes first, largest first
    expect(shown.filter((f) => f.firm === "Third Harbor Partners")).toHaveLength(1); // one line per raise
    expect(shown.some((f) => /TowerBrook|Offshore|Series/.test(f.firm))).toBe(false);
    expect(more).toBe(list.length - 10);
    const html = renderIssueEmail(issue({ fund_tracker: list, deal_tracker: [deal(1)] }), opts);
    expect(html).toContain("more in the fund tracker</a>");
    expect(html).not.toContain("GIP BLK");
    // A short, clean list is printed as it is.
    expect(emailFunds([fund("A Capital", "Fund I", 200), fund("B Capital", "Fund II", 300)])).toMatchObject({ more: 0, shown: [{ firm: "A Capital" }, { firm: "B Capital" }] });
  });
  it("leaves a heading off a portfolio page out of the deals worth your time", () => {
    const radar = (headline: string, confirmed: boolean) => ({ headline, body: null, found_via: "Portfolio page", source: "x", source_url: null, confirmed });
    const html = renderIssueEmail(issue({ deal_tracker: [deal(1)], below_radar: [radar("Woodlawn Partners adds Other", false), radar("Woodlawn Partners adds Logistics", false), radar("Ridge Capital adds Acme Logistics", false)] }), opts);
    expect(html).not.toContain("Woodlawn Partners adds");
    expect(html).toContain("Ridge Capital adds Acme Logistics");
  });
});

describe("a Lede told on a below-the-radar deal", () => {
  it("links to that deal's story and does not run it again in the list", () => {
    const radar = { headline: "Calder Ridge Partners added Harlow Fastener Supply to Meridian Industrial", body: "Meridian Industrial acquired Harlow.", found_via: "Banker tombstone", source: "x", source_url: null, confirmed: true, story: ref, lead: true };
    const html = renderIssueEmail(issue({ editors_note: { headline: "Meridian buys Harlow", paragraphs: ["The short of it."] }, deal_tracker: [deal(1), deal(2)], below_radar: [radar] }), opts);
    expect(html.split(`href="https://thegppulse.com${ref.path}?utm_source=newsletter`).length - 1).toBe(1); // under the Lede only
    expect(html).not.toContain(ref.brief.slice(0, 40));
    expect(html).toContain("<b>Sponsor 1 Capital buys</b> ");
  });
});
