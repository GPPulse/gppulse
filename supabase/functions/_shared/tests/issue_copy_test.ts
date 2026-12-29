// The rules added after issue No. 42 (Dec 29, 2026): a people row with no firm named, a summary that
// talks about the article, a headline with its date attached, a sign-off built on a file name, and
// the marking of the letter's own links.
import { closingProblem, dropMeta, plainTitle } from "../lint.ts";
import { namesNoFirm, peopleByFirm, realScoops, rundown } from "../layout.ts";
import { tagSiteLinks } from "../links.ts";
import { emptyContent } from "../content.ts";

const assert = (v: unknown, msg = "expected true") => { if (!v) throw new Error(msg); };
const assertEquals = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };
const art = (title: string, summary = "") => ({ id: title, title, summary, category: "people_moves", source: "feed", source_url: "https://example.com/a" });

Deno.test("a people headline that never names the firm is left out", () => {
  assert(namesNoFirm("Private equity firm"));
  assert(namesNoFirm("A Dallas-based investment firm"));
  assert(!namesNoFirm("Riata Capital Group"));
  assert(!namesNoFirm("The Riverside Company"));
  const groups = peopleByFirm([art("Private equity firm names new hire, promotions; longtime plantation director to step down"), art("Trivest Partners promotes Jane Doe to Principal")] as never);
  assertEquals(groups.length, 1);
  assertEquals(groups[0].firm, "Trivest Partners");
});

Deno.test("the rundown names firms only when every move has one", () => {
  const c = { ...emptyContent("daily"), people_moves: [art("Philippe Allain Joins ThinkEquity as Senior Managing Director"), art("Trivest Partners promotes Jane Doe to Principal")] };
  const line = rundown(c as never).find((l) => l.startsWith("People:"));
  assertEquals(line, "People: 2 moves.");
});

Deno.test("a summary loses the classifier's remarks about the article", () => {
  assertEquals(
    dropMeta("It finds add-on deals outnumbering platform deals since 2024. The article is a data-driven market observation rather than a specific transaction."),
    "It finds add-on deals outnumbering platform deals since 2024.",
  );
  assertEquals(dropMeta("The report finds defaults rising. Rates stay near 5%."), "The report finds defaults rising. Rates stay near 5%.");
  assertEquals(dropMeta(null), null);
});

Deno.test("a headline loses the date a feed appended", () => {
  assertEquals(plainTitle("Top 15 Private Equity Add-On Investors in 2026 by Firm Size December 28, 2026"), "Top 15 Private Equity Add-On Investors in 2026 by Firm Size");
  assertEquals(plainTitle("Riata recapitalizes Alloy Automotive"), "Riata recapitalizes Alloy Automotive");
});

Deno.test("a sign-off built on a file name, a trail or its own count does not print", () => {
  assert(closingProblem("Five new portfolio companies came across today, and one of them is named Evergate logo.png."));
  assert(closingProblem("Three platforms closed before lunch."));
  assertEquals(closingProblem("Nobody has yet rolled up European-car repair. Somebody just started."), null);
  assertEquals(closingProblem(null), null);
});

Deno.test("an image name is not a company", () => {
  const list = [{ headline: "Woodlawn Partners adds Evergate logo.png", confirmed: true }, { headline: "Riata Capital Group recapitalizes Alloy Automotive Partners", confirmed: true }];
  assertEquals(realScoops(list as never).length, 1);
});

Deno.test("the letter's own links are marked; token, partner and outside links are not", () => {
  const html = '<a href="https://thegppulse.com/issues/x">a</a><a href="https://thegppulse.com/#subscribe">b</a><a href="https://thegppulse.com/tip?kind=closing">c</a><a href="https://thegppulse.com/unsubscribe?token=abc">d</a><a href="https://thegppulse.com/go/1">e</a><a href="https://example.com/x">f</a><a href="https://thegppulse.com">g</a>';
  const out = tagSiteLinks(html, "https://thegppulse.com/", "issue-43");
  const t = "utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=issue-43";
  assert(out.includes(`href="https://thegppulse.com/issues/x?${t}"`));
  assert(out.includes(`href="https://thegppulse.com/?${t}#subscribe"`), "fragment");
  assert(out.includes(`href="https://thegppulse.com/tip?kind=closing&amp;${t}"`));
  assert(out.includes('href="https://thegppulse.com/unsubscribe?token=abc"'));
  assert(out.includes('href="https://thegppulse.com/go/1"'));
  assert(out.includes('href="https://example.com/x"'));
  assert(out.includes(`href="https://thegppulse.com?${t}"`));
  assertEquals(tagSiteLinks(out, "https://thegppulse.com", "issue-43"), out);
});
