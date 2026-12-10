import { describe, expect, it } from "vitest";
import { type Booking, partnerLink, unitsFor, withUtm } from "../../supabase/functions/_shared/partners";
import { renderIssueEmail } from "../../supabase/functions/_shared/email";
import { emptyContent } from "../../supabase/functions/_shared/content";
import { withUtm as goUtm } from "../../api/go.js";
import { render } from "../../api/_lib/pages.js";

const b = (over: Partial<Booking>): Booking => ({
  id: "11111111-1111-4111-8111-111111111111", advertiser: "Harbor Credit", placement: "presenting", headline: "Unitranche to $40M", body: "Term sheets in five days.",
  cta_text: "See financings", cta_url: "https://example.com/lmm", logo_url: null, starts_on: "2026-12-14", ends_on: "2026-12-18", status: "live", created_at: "2026-12-01T00:00:00Z", ...over,
});
const opts = { siteUrl: "https://thegppulse.com", issueNumber: 30, issueDate: new Date("2026-12-15T11:00:00Z"), subject: "s", preheader: null, webUrl: "https://thegppulse.com/archive/x", unsubscribeUrl: "u", preferencesUrl: "p?token=t", referralUrl: "r", referralCount: 0, firstName: null, postalAddress: "a", editorName: "The GP Pulse", editorTitle: "", newsletterId: "22222222-2222-4222-8222-222222222222" };

describe("unitsFor", () => {
  it("runs a live booking only inside its dates", () => {
    expect(unitsFor([b({})], "2026-12-15")).toHaveLength(1);
    expect(unitsFor([b({})], "2026-12-13")).toHaveLength(0);
    expect(unitsFor([b({})], "2026-12-19")).toHaveLength(0);
  });
  it("never runs a draft, a paused booking or one without an https link", () => {
    expect(unitsFor([b({ status: "draft" })], "2026-12-15")).toHaveLength(0);
    expect(unitsFor([b({ status: "paused" })], "2026-12-15")).toHaveLength(0);
    expect(unitsFor([b({ cta_url: "http://example.com" })], "2026-12-15")).toHaveLength(0);
    expect(unitsFor([b({ cta_url: "javascript:alert(1)" })], "2026-12-15")).toHaveLength(0);
  });
  it("holds one presenting partner a day and alternates two booked together", () => {
    const two = [b({}), b({ id: "33333333-3333-4333-8333-333333333333", advertiser: "Ridgeline Admin", created_at: "2026-12-02T00:00:00Z" })];
    const mon = unitsFor(two, "2026-12-14"), tue = unitsFor(two, "2026-12-15");
    expect(mon).toHaveLength(1); expect(tue).toHaveLength(1);
    expect(mon[0].advertiser).not.toBe(tue[0].advertiser);
  });
  it("caps classifieds at three and leaves price and notes off the stored unit", () => {
    const many = [1, 2, 3, 4, 5].map((i) => b({ id: `4444444${i}-4444-4444-8444-444444444444`, placement: "classified" }));
    const u = unitsFor(many, "2026-12-15");
    expect(u).toHaveLength(3);
    expect(Object.keys(u[0])).not.toContain("price_usd");
    expect(Object.keys(u[0])).not.toContain("notes");
  });
});

describe("partner links", () => {
  it("go through /go with the issue, and carry nothing about the reader", () => {
    const l = partnerLink("https://thegppulse.com/", { id: "abc" }, "nid");
    expect(l).toBe("https://thegppulse.com/go/abc?n=nid");
    expect(partnerLink("https://thegppulse.com", { id: "abc" }, null, "web")).toBe("https://thegppulse.com/go/abc?s=web");
  });
  it("tags the destination unless the partner tagged it", () => {
    expect(withUtm("https://example.com/x", 30)).toContain("utm_source=thegppulse");
    expect(withUtm("https://example.com/x?utm_source=theirs", 30)).not.toContain("thegppulse");
    expect(goUtm("http://example.com", "partner")).toBeNull();
    expect(goUtm("javascript:alert(1)", "partner")).toBeNull();
  });
});

describe("the email", () => {
  it("prints nothing paid when nothing is booked", () => {
    const html = renderIssueEmail(emptyContent(), opts);
    expect(html).not.toContain("Presented by");
    expect(html).not.toContain("/go/");
    expect(html).not.toContain("Classifieds");
  });
  it("labels every placement and links through /go", () => {
    const c = { ...emptyContent(), partners: unitsFor([b({}), b({ id: "55555555-5555-4555-8555-555555555555", placement: "classified", advertiser: "Summit QoE", headline: "QoE in ten days" })], "2026-12-15") };
    const html = renderIssueEmail(c, opts);
    expect(html).toContain("Presented by Harbor Credit");
    expect(html).toContain("https://thegppulse.com/go/11111111-1111-4111-8111-111111111111?n=22222222-2222-4222-8222-222222222222");
    expect(html).toContain("Classifieds · paid");
    expect(html).not.toContain("https://example.com/lmm"); // the raw destination never appears; clicks are counted
  });
  it("escapes what an advertiser supplies", () => {
    const c = { ...emptyContent(), partners: unitsFor([b({ headline: "<script>x</script>", body: "a <b> \"q\"" })], "2026-12-15") };
    const html = renderIssueEmail(c, opts);
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("/advertise", () => {
  it("is a real page that says paid placements are labelled", async () => {
    const r = await render("/advertise");
    expect(r.status).toBe(200);
    expect(r.page.main).toContain("Presenting partner");
    expect(r.page.main).toContain("Every placement is labelled");
  });
});
