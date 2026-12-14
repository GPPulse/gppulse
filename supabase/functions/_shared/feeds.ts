// Reading RSS and Atom feeds: the parser, a fetch that survives the failures the nightly run
// records, and the news-search fallback for a publisher that will not serve its feed.
// No imports and no database, so the tests can drive every path with a scripted fetch.
//
// What the run log showed (Dec 14, 15 of 97 feeds failing every night):
//   http 403            the site refuses one browser signature and often accepts another
//   fetch error         the connection failed outright; frequently only the www or the bare host is broken
//   not a feed          the address answers with an HTML page (a challenge, or the site's news page)
//   http 404            the feed moved; retrying does not help
// fetchFeed tries up to three signatures with a pause between them, follows the feed a page
// advertises in its <head>, swaps www for the bare host after a second connection failure, and
// sends If-None-Match / If-Modified-Since when the caller holds them from the last good read.

export interface FeedItem { title: string; link: string; published: Date | null; summary: string }
export interface Validators { etag?: string | null; lastModified?: string | null }
export interface FeedResult {
  /** "ok", "not a feed", "http 403", "fetch error: …" */
  status: string;
  xml: string;
  /** The server answered 304: nothing new since the validators were issued. */
  notModified: boolean;
  etag: string | null;
  lastModified: string | null;
  /** The address that finally answered (after discovery or a host swap). */
  url: string;
  attempts: number;
}
export type Fetcher = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal; redirect: "follow" }) => Promise<Response>;
export interface FetchOptions {
  fetcher?: Fetcher;
  sleep?: (ms: number) => Promise<void>;
  validators?: Validators;
  timeoutMs?: number;
  maxAttempts?: number;
}

export const USER_AGENTS = [
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
  // Some publishers refuse anything that claims to be a browser from a data centre and serve a declared reader.
  "Mozilla/5.0 (compatible; GPPulse-FeedReader/1.0; +https://thegppulse.com)",
];
const ACCEPT = "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.5";
const MAX_WAIT_MS = 5000;

// ---- parser (regex-based; standard feeds only, which is all we read) ---------------------------
const pick = (xml: string, tag: string): string | null => {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1] : null;
};
const decode = (s: string): string =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
/** CDATA → decode entities (feeds often embed escaped HTML) → strip tags → decode once more for the text itself. */
export const unwrap = (s: string | null): string =>
  decode(decode((s ?? "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

export const looksLikeFeed = (text: string): boolean => /<rss[\s>]|<feed[\s>]|<rdf:RDF[\s>]|<channel[\s>]/i.test(text.slice(0, 4000));

/** RSS 2.0, RSS 1.0 (RDF) and Atom. Items without a title or an http link are dropped. */
export function parseFeed(xml: string): FeedItem[] {
  const items: FeedItem[] = [];
  const isAtom = /<feed[\s>]/i.test(xml) && /<entry[\s>]/i.test(xml);
  const blocks = xml.match(isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi) ?? [];
  for (const b of blocks) {
    const title = unwrap(pick(b, "title"));
    let link = "";
    if (isAtom) {
      const alt = b.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) ?? b.match(/<link[^>]*href=["']([^"']+)["']/i);
      link = decode(alt?.[1] ?? "");
    } else {
      link = unwrap(pick(b, "feedburner:origLink")) || unwrap(pick(b, "link")) || decode(b.match(/<link[^>]*href=["']([^"']+)["']/i)?.[1] ?? "") || unwrap(pick(b, "guid"));
    }
    const dateRaw = pick(b, "pubDate") ?? pick(b, "published") ?? pick(b, "updated") ?? pick(b, "dc:date");
    const published = dateRaw ? new Date(unwrap(dateRaw)) : null;
    const summary = unwrap(pick(b, "content:encoded") ?? pick(b, "description") ?? pick(b, "summary") ?? pick(b, "content")).slice(0, 3000);
    if (title && /^https?:\/\//i.test(link)) items.push({ title, link, published: published && !isNaN(published.getTime()) ? published : null, summary });
  }
  return items;
}

/** The feed an HTML page advertises in its head, as an absolute address. Comment feeds are ignored. */
export function discoverFeedLink(html: string, baseUrl: string): string | null {
  for (const tag of html.slice(0, 60000).match(/<link\b[^>]*>/gi) ?? []) {
    if (!/rel=["']?alternate/i.test(tag) || !/type=["']?application\/(rss|atom)\+xml/i.test(tag)) continue;
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1];
    if (!href || /comments/i.test(href)) continue;
    try {
      const abs = new URL(decode(href), baseUrl).toString();
      if (/^https?:/.test(abs) && abs !== baseUrl) return abs;
    } catch { /* not an address */ }
  }
  return null;
}

/** How long to wait before the next try: the server's Retry-After when it sends one, else a doubling pause. Never more than five seconds. */
export function retryDelayMs(retryAfter: string | null, attempt: number, now = Date.now()): number {
  if (retryAfter) {
    const secs = Number(retryAfter);
    const ms = Number.isFinite(secs) ? secs * 1000 : new Date(retryAfter).getTime() - now;
    if (Number.isFinite(ms) && ms > 0) return Math.min(ms, MAX_WAIT_MS);
  }
  return Math.min(600 * 2 ** attempt, MAX_WAIT_MS);
}

/** www.example.com ↔ example.com. Null for hosts where that makes no sense (a feed. or news. subdomain, an IP). */
export function wwwVariant(url: string): string | null {
  try {
    const u = new URL(url);
    if (/^\d+(\.\d+){3}$/.test(u.hostname)) return null;
    if (u.hostname.startsWith("www.")) u.hostname = u.hostname.slice(4);
    else if (u.hostname.split(".").length === 2) u.hostname = `www.${u.hostname}`;
    else return null;
    return u.toString();
  } catch { return null; }
}

const fail = (status: string, url: string, attempts: number): FeedResult => ({ status, xml: "", notModified: false, etag: null, lastModified: null, url, attempts });

export async function fetchFeed(url: string, opts: FetchOptions = {}): Promise<FeedResult> {
  const fetcher: Fetcher = opts.fetcher ?? ((u, init) => fetch(u, init));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = opts.timeoutMs ?? 10000;
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 3);
  const v = opts.validators ?? {};
  let target = url, status = "not tried", attempts = 0, discovered = false, swapped = false, netErrors = 0;

  for (let n = 0; n < maxAttempts; n++) {
    attempts++;
    const headers: Record<string, string> = { "User-Agent": USER_AGENTS[n % USER_AGENTS.length], Accept: ACCEPT, "Accept-Language": "en-US,en;q=0.9" };
    // Validators belong to the address they were issued for, and only the first try uses them:
    // a retry wants the full document.
    const conditional = attempts === 1 && Boolean(v.etag || v.lastModified);
    if (conditional && v.etag) headers["If-None-Match"] = v.etag;
    if (conditional && v.lastModified) headers["If-Modified-Since"] = v.lastModified;

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res: Response, text = "";
    try {
      res = await fetcher(target, { headers, signal: ctl.signal, redirect: "follow" });
      if (res.ok) text = await res.text(); else await res.body?.cancel().catch(() => {});
    } catch (e) {
      clearTimeout(timer);
      status = `fetch error: ${String(e).slice(0, 80)}`;
      netErrors++;
      if (netErrors >= 2 && !swapped) { const alt = wwwVariant(target); if (alt) { target = alt; swapped = true; } }
      if (n < maxAttempts - 1) await sleep(retryDelayMs(null, n));
      continue;
    }
    clearTimeout(timer);

    if (res.status === 304 && conditional) return { status: "ok", xml: "", notModified: true, etag: v.etag ?? null, lastModified: v.lastModified ?? null, url: target, attempts };
    if (res.ok) {
      if (looksLikeFeed(text)) return { status: "ok", xml: text, notModified: false, etag: res.headers.get("etag"), lastModified: res.headers.get("last-modified"), url: target, attempts };
      status = "not a feed";
      // A news page that names its feed: read that instead, once, without spending a try.
      const advertised = discovered ? null : discoverFeedLink(text, res.url || target);
      if (advertised) { target = advertised; discovered = true; n--; continue; }
      if (n < maxAttempts - 1) await sleep(retryDelayMs(null, n));
      continue;
    }
    status = `http ${res.status}`;
    // Gone or never there: another signature will not find it.
    if ([400, 401, 404, 410].includes(res.status)) break;
    if (n < maxAttempts - 1) await sleep(retryDelayMs(res.headers.get("retry-after"), n));
  }
  return fail(status, target, attempts);
}

// ---- when the publisher will not serve its feed ------------------------------------------------
const DEAL_TERMS = '(acquires OR acquired OR acquisition OR "private equity" OR recapitalization OR "add-on")';
/** Publishers that run one site per market under a path: the market is part of the scope. */
const PATH_SCOPED = /^(bizjournals\.com)$/;

/**
 * A Google News search feed restricted to the publisher behind a feed address, for a feed that has
 * failed several nights running. A sponsor's own site is searched whole; a publication is searched
 * for deal words, so a business journal does not hand the classifier its restaurant reviews.
 * Null for feeds that are already a news search.
 */
export function fallbackSearchUrl(feedUrl: string, opts: { firm?: boolean; days?: number } = {}): string | null {
  let u: URL;
  try { u = new URL(feedUrl); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www|feed|feeds|rss)\./, "");
  if (/(^|\.)(google\.com|bing\.com|msn\.com)$/.test(host)) return null;
  let scope = host;
  if (PATH_SCOPED.test(host)) {
    const seg = u.pathname.split("/").filter(Boolean)[0];
    if (seg && /^[a-z][a-z-]+$/.test(seg)) scope += `/${seg}`;
  }
  const q = `site:${scope}${opts.firm ? "" : ` ${DEAL_TERMS}`} when:${opts.days ?? 3}d`;
  return `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
}

// ---- politeness --------------------------------------------------------------------------------
/**
 * Runs jobs for the same host one after another with a gap between them, and different hosts side
 * by side. Twenty search feeds fired at one host in the same instant is how a 429 starts.
 */
export function hostQueue(gapMs: number, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const tails = new Map<string, Promise<unknown>>();
  return function onHost<T>(url: string, job: () => Promise<T>): Promise<T> {
    let host = url;
    try { host = new URL(url).hostname.toLowerCase(); } catch { /* keep the raw string as the key */ }
    const run = (tails.get(host) ?? Promise.resolve()).then(job);
    tails.set(host, run.then(() => sleep(gapMs), () => sleep(gapMs)));
    return run;
  };
}
