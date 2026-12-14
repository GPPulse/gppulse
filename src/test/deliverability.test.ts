import { describe, expect, it } from "vitest";
import { mailLink, unwrapRedirect } from "../../supabase/functions/_shared/links";
import { applyRamp, rampCap } from "../../supabase/functions/_shared/ramp";
import { deskAction } from "../../supabase/functions/inbound-email/desk";
import { emptyContent } from "../../supabase/functions/_shared/content";
import { renderIssueEmail, renderWelcomeEmail } from "../../supabase/functions/_shared/email";

describe("links in an issue", () => {
  it("unwraps a Bing click tracker to the publisher's page", () => {
    const bing = "http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;aid=&amp;tid=6b17&amp;url=https%3a%2f%2fpulse2.com%2faltair-industries-closes-fund%2f&amp;c=1";
    expect(unwrapRedirect(bing)).toBe("https://pulse2.com/altair-industries-closes-fund/");
    expect(mailLink(bing)).toBe("https://pulse2.com/altair-industries-closes-fund/");
  });
  it("drops redirectors it cannot unwrap, shorteners and shared hosting", () => {
    expect(mailLink("https://news.google.com/rss/articles/CBMirgFBVV95cUxN?oc=5")).toBeNull();
    expect(mailLink("https://bit.ly/3abc")).toBeNull();
    expect(mailLink("https://gppulse.vercel.app/tip")).toBeNull();
    expect(mailLink("javascript:alert(1)")).toBeNull();
    expect(mailLink(null)).toBeNull();
  });
  it("keeps publisher links and upgrades http", () => {
    expect(mailLink("http://www.businesswire.com/news/home/2026/en/x")).toBe("https://www.businesswire.com/news/home/2026/en/x");
    expect(mailLink("https://peprofessional.com/2026/12/a-deal/")).toBe("https://peprofessional.com/2026/12/a-deal/");
  });
  it("never prints a redirector in a rendered issue", () => {
    const c = emptyContent("daily");
    c.top_headlines = [
      { title: "Bing item", summary: "s", source: "x", source_url: "http://www.bing.com/news/apiclick.aspx?url=https%3a%2f%2fexample.com%2fa", category: "deal_flow" },
      { title: "Google item", summary: "s", source: "x", source_url: "https://news.google.com/rss/articles/CBMiabc", category: "deal_flow" },
    ] as never;
    const html = renderIssueEmail(c, { siteUrl: "https://thegppulse.com", issueNumber: 1, issueDate: new Date("2026-12-09T12:00:00Z"), subject: "s", preheader: "p", webUrl: "https://thegppulse.com/archive/x", preferencesUrl: "https://thegppulse.com/preferences", unsubscribeUrl: "https://thegppulse.com/unsubscribe", postalAddress: "addr", editorName: "The GP Pulse", referralCount: 0, referralUrl: "https://thegppulse.com/?ref=1" } as never);
    expect(html).not.toMatch(/bing\.com|news\.google\.com|vercel\.app/);
    expect(html).toContain("https://example.com/a");
    expect(html).toContain("Google item");
  });
});

describe("send ramp", () => {
  it("never holds back a small list", () => {
    expect(rampCap(0)).toBe(200);
    expect(rampCap(1)).toBe(200);
    expect(applyRamp([1, 2, 3], rampCap(1)).deferred).toEqual([]);
  });
  it("lets volume grow by half on the recent high", () => {
    expect(rampCap(400)).toBe(600);
    expect(rampCap(1000)).toBe(1500);
  });
  it("serves the longest-subscribed first and defers the rest", () => {
    const list = Array.from({ length: 5000 }, (_, i) => i);
    const { send, deferred } = applyRamp(list, rampCap(1000));
    expect(send.length).toBe(1500);
    expect(send[0]).toBe(0);
    expect(deferred.length).toBe(3500);
  });
});

describe("mail to the desk address", () => {
  const h = {};
  it("passes a reader's reply on", () => expect(deskAction({ from: "a@firm.com", subject: "Re: Millpond buys The Chronicle", headers: h })).toBe("forward"));
  it("honors an unsubscribe sent by mail", () => expect(deskAction({ from: "a@firm.com", subject: "unsubscribe", headers: h })).toBe("unsubscribe"));
  it("drops auto-replies and bounces", () => {
    expect(deskAction({ from: "a@firm.com", subject: "Automatic reply: Millpond", headers: h })).toBe("drop");
    expect(deskAction({ from: "a@firm.com", subject: "Re: x", headers: { "Auto-Submitted": "auto-replied" } })).toBe("drop");
    expect(deskAction({ from: "mailer-daemon@googlemail.com", subject: "Delivery Status Notification (Failure)", headers: h })).toBe("drop");
  });
});

describe("welcome email", () => {
  it("asks for a reply", () => {
    const html = renderWelcomeEmail({ siteUrl: "https://thegppulse.com", firstName: null, referralUrl: "r", latestIssueUrl: null, unsubscribeUrl: "u", preferencesUrl: "p", postalAddress: "addr", editorName: "The GP Pulse", editorTitle: "" });
    expect(html).toContain("hit reply");
  });
});
