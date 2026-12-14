import { discoverFeedLink, fallbackSearchUrl, fetchFeed, hostQueue, parseFeed, retryDelayMs, USER_AGENTS, wwwVariant, type Fetcher } from "../feeds.ts";
import { candidatesFor, DEALISH, FEED_CANDIDATES } from "../feed-candidates.ts";

const eq = (a: unknown, b: unknown, msg: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };
const ok = (v: unknown, msg: string) => { if (!v) throw new Error(msg); };

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Wire</title>
<item><title><![CDATA[Example Capital Acquires Widget &amp; Co.]]></title><link>https://wire.example/a?x=1&amp;y=2</link><pubDate>Mon, 14 Dec 2026 13:00:00 GMT</pubDate><description>&lt;p&gt;Add-on for its platform.&lt;/p&gt;</description></item>
<item><title>No link here</title><description>dropped</description></item>
<item><title>Guid only</title><guid isPermaLink="true">https://wire.example/b</guid></item>
</channel></rss>`;
const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Fund closes</title><link rel="alternate" href="https://pub.example/fund"/><updated>2026-12-11T09:00:00Z</updated><summary>Final close.</summary></entry></feed>`;
const RDF = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>Old</title></channel><item rdf:about="https://old.example/1"><title>Sale of Example Foundry</title><link>https://old.example/1</link><dc:date>2026-12-10T00:00:00Z</dc:date></item></rdf:RDF>`;

/** A fetch that plays back a script and records what it was asked. */
function scripted(steps: Array<Response | Error | ((url: string) => Response)>) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetcher: Fetcher = (url, init) => {
    calls.push({ url, headers: init.headers });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    if (step instanceof Error) return Promise.reject(step);
    return Promise.resolve(typeof step === "function" ? step(url) : step);
  };
  const waits: number[] = [];
  const sleep = (ms: number) => { waits.push(ms); return Promise.resolve(); };
  return { fetcher, sleep, calls, waits };
}
const xml = (body: string, headers: Record<string, string> = {}) => new Response(body, { status: 200, headers: { "content-type": "application/rss+xml", ...headers } });
const http = (status: number, headers: Record<string, string> = {}) => new Response(status === 304 ? null : "no", { status, headers });

Deno.test("parser: RSS with CDATA and escaped HTML, guid as the link, items without a link dropped", () => {
  const items = parseFeed(RSS);
  eq(items.map((i) => i.title), ["Example Capital Acquires Widget & Co.", "Guid only"], "titles");
  eq(items[0].link, "https://wire.example/a?x=1&y=2", "entities in the link are decoded");
  eq(items[0].summary, "Add-on for its platform.", "summary is plain text");
  eq(items[0].published?.toISOString(), "2026-12-14T13:00:00.000Z", "date");
  eq(items[1].published, null, "no date is null, not now");
});

Deno.test("parser: Atom and RSS 1.0", () => {
  eq(parseFeed(ATOM).map((i) => [i.title, i.link]), [["Fund closes", "https://pub.example/fund"]], "atom");
  const rdf = parseFeed(RDF);
  eq([rdf[0].title, rdf[0].link, rdf[0].published?.toISOString().slice(0, 10)], ["Sale of Example Foundry", "https://old.example/1", "2026-12-10"], "rdf with dc:date");
});

Deno.test("403 for one browser signature, served to the next", async () => {
  const s = scripted([http(403), xml(RSS, { etag: '"v2"', "last-modified": "Mon, 14 Dec 2026 13:00:00 GMT" })]);
  const r = await fetchFeed("https://wire.example/feed", s);
  eq([r.status, r.attempts, r.etag, r.lastModified], ["ok", 2, '"v2"', "Mon, 14 Dec 2026 13:00:00 GMT"], "result");
  ok(s.calls[0].headers["User-Agent"] !== s.calls[1].headers["User-Agent"], "the retry must not repeat the refused signature");
  eq(s.waits.length, 1, "one pause between the tries");
});

Deno.test("refused three times: the last status is reported and nothing is parsed", async () => {
  const s = scripted([http(403)]);
  const r = await fetchFeed("https://wire.example/feed", s);
  eq([r.status, r.xml, r.attempts], ["http 403", "", 3], "result");
  eq(s.calls.map((c) => c.headers["User-Agent"]), USER_AGENTS, "each signature tried once");
});

Deno.test("a missing feed is not retried", async () => {
  const s = scripted([http(404)]);
  const r = await fetchFeed("https://wire.example/gone.xml", s);
  eq([r.status, r.attempts], ["http 404", 1], "result");
});

Deno.test("connection fails twice on www: the bare host is tried", async () => {
  const s = scripted([new TypeError("error sending request"), new TypeError("error sending request"), xml(RSS)]);
  const r = await fetchFeed("https://www.wire.example/rss/home/?rss=abc", s);
  eq([r.status, r.url], ["ok", "https://wire.example/rss/home/?rss=abc"], "result");
  eq(s.calls.map((c) => new URL(c.url).hostname), ["www.wire.example", "www.wire.example", "wire.example"], "hosts tried");
  eq(wwwVariant("https://tiderock.example/feed/"), "https://www.tiderock.example/feed/", "bare to www");
  eq(wwwVariant("https://feed.wire.example/rss"), null, "a named subdomain is left alone");
});

Deno.test("connection never succeeds: a fetch error, not a throw", async () => {
  const s = scripted([new TypeError("error sending request from 10.0.0.1")]);
  const r = await fetchFeed("https://www.wire.example/feed", s);
  ok(r.status.startsWith("fetch error: TypeError"), `status was ${r.status}`);
  eq(r.attempts, 3, "attempts");
});

Deno.test("conditional request: validators go out once, a 304 is a good read with nothing new", async () => {
  const s = scripted([http(304)]);
  const r = await fetchFeed("https://wire.example/feed", { ...s, validators: { etag: '"v1"', lastModified: "Fri, 11 Dec 2026 00:00:00 GMT" } });
  eq([r.status, r.notModified, r.xml, r.etag], ["ok", true, "", '"v1"'], "result");
  eq([s.calls[0].headers["If-None-Match"], s.calls[0].headers["If-Modified-Since"]], ['"v1"', "Fri, 11 Dec 2026 00:00:00 GMT"], "validators sent");

  const t = scripted([http(503), xml(RSS)]);
  await fetchFeed("https://wire.example/feed", { ...t, validators: { etag: '"v1"' } });
  eq([t.calls[0].headers["If-None-Match"], t.calls[1].headers["If-None-Match"]], ['"v1"', undefined], "a retry asks for the whole feed");

  const u = scripted([http(304)]);
  const bad = await fetchFeed("https://wire.example/feed", u);
  eq([bad.status, bad.notModified], ["http 304", false], "a 304 nobody asked for is a failure");
});

Deno.test("a news page that names its feed: the feed is read instead, once", async () => {
  const page = `<html><head><link rel="alternate" type="application/rss+xml" title="Comments" href="/comments/feed/"><link rel="alternate" type="application/rss+xml" href="/news/feed/?a=1&amp;b=2"></head><body>News</body></html>`;
  const s = scripted([(url) => url.includes("/news/feed/") ? xml(RSS) : new Response(page, { status: 200, headers: { "content-type": "text/html" } })]);
  const r = await fetchFeed("https://firm.example/feed/", s);
  eq([r.status, r.url, r.attempts], ["ok", "https://firm.example/news/feed/?a=1&b=2", 2], "result");
  eq(discoverFeedLink("<html><head></head></html>", "https://firm.example/"), null, "nothing advertised");

  const loop = scripted([() => new Response(page, { status: 200 })]);
  const stuck = await fetchFeed("https://firm.example/feed/", loop);
  eq([stuck.status, loop.calls.length], ["not a feed", 4], "discovery happens once; then the three signatures run out");
});

Deno.test("429: the server's Retry-After is honoured, up to five seconds", async () => {
  const s = scripted([http(429, { "retry-after": "2" }), http(429, { "retry-after": "600" }), xml(ATOM)]);
  const r = await fetchFeed("https://search.example/rss", s);
  eq([r.status, s.waits], ["ok", [2000, 5000]], "waits");
  eq(retryDelayMs(null, 0), 600, "first pause");
  eq(retryDelayMs(null, 1), 1200, "second pause doubles");
  eq(retryDelayMs("Mon, 14 Dec 2026 00:00:03 GMT", 0, Date.parse("2026-12-14T00:00:00Z")), 3000, "a date works too");
});

Deno.test("news-search fallback: scoped to the publisher, deal words for publications, none for a sponsor", () => {
  const q = (u: string | null) => u ? new URL(u).searchParams.get("q") : null;
  eq(q(fallbackSearchUrl("https://www.bizjournals.com/dallas/news/mergers-and-acquisitions/feed")), 'site:bizjournals.com/dallas (acquires OR acquired OR acquisition OR "private equity" OR recapitalization OR "add-on") when:3d', "business journal keeps its market");
  ok(q(fallbackSearchUrl("https://www.pehub.com/feed/"))!.startsWith("site:pehub.com (acquires"), "trade site");
  ok(q(fallbackSearchUrl("https://www.businesswire.com/rss/home/?rss=abc"))!.startsWith("site:businesswire.com "), "wire");
  ok(q(fallbackSearchUrl("https://feed.businesswire.com/rss/home/?rss=abc"))!.startsWith("site:businesswire.com "), "feed. is not part of the site");
  eq(q(fallbackSearchUrl("https://tiderock.example/feed/", { firm: true, days: 7 })), "site:tiderock.example when:7d", "a sponsor's site is searched whole");
  eq(fallbackSearchUrl("https://www.bing.com/news/search?q=x&format=rss"), null, "a search feed has no fallback");
  eq(fallbackSearchUrl("https://news.google.com/rss/search?q=x"), null, "nor does this one");
  ok(new URL(fallbackSearchUrl("https://www.pehub.com/feed/")!).hostname === "news.google.com", "host");
});

Deno.test("same host one at a time, other hosts alongside", async () => {
  let running = 0, most = 0;
  const order: string[] = [];
  const onHost = hostQueue(0, () => Promise.resolve());
  const job = (name: string) => async () => { running++; most = Math.max(most, running); order.push(`start ${name}`); await new Promise((r) => setTimeout(r, 5)); order.push(`end ${name}`); running--; return name; };
  const out = await Promise.all([onHost("https://news.example/rss?q=1", job("a")), onHost("https://news.example/rss?q=2", job("b")), onHost("https://news.example/rss?q=3", async () => { throw new Error("boom"); }).catch(() => "c failed"), onHost("https://news.example/rss?q=4", job("d"))]);
  eq(out, ["a", "b", "c failed", "d"], "results; a failure does not stop the queue");
  eq(order, ["start a", "end a", "start b", "end b", "start d", "end d"], "one at a time");
  eq(most, 1, "never two at once on one host");

  running = 0; most = 0;
  const other = hostQueue(0, () => Promise.resolve());
  await Promise.all([other("https://one.example/feed", job("x")), other("https://two.example/feed", job("y"))]);
  eq(most, 2, "different hosts overlap");
});

Deno.test("candidates: unique, https, none already read, a moving slice", () => {
  const urls = FEED_CANDIDATES.map((c) => c.url);
  eq(new Set(urls).size, urls.length, "no address twice");
  ok(urls.every((u) => u.startsWith("https://")), "https only");
  ok(FEED_CANDIDATES.length >= 30, "thirty or more");
  const known = ["https://www.insurancejournal.com/rss/news/", "http://PR.com/rss/news-by-category/36.xml"];
  const all = candidatesFor(0, 1000, known);
  eq(all.length, FEED_CANDIDATES.length - 2, "known addresses are left out, whatever their spelling");
  const nights = new Set<string>();
  for (let d = 0; d < 8; d++) for (const c of candidatesFor(20800 + d, 12, [])) nights.add(c.url);
  eq(nights.size, FEED_CANDIDATES.length, "every candidate gets a turn within eight nights");
  eq(candidatesFor(3, 12, []).length, 12, "twelve a night");
  ok(DEALISH.test("Example Capital-backed Widget Co. acquires Gadget Inc."), "deal headline");
  ok(!DEALISH.test("Five tax changes to watch in 2027"), "not a deal headline");
});
