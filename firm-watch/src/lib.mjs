// Shared helpers for the GP Pulse firm watch: polite fetching, page parsing, classification.
import * as cheerio from 'cheerio';
import { XMLParser } from 'fast-xml-parser';

export const UA = 'GPPulseBot/1.0 (+https://thegppulse.com/bot; newsletter firm watch)';
// ---------- fetching ----------

// Politeness: at most one request to a given host every HOST_GAP ms, however many workers are
// running. Sites that say "slow down" (429) or are briefly down (502-504) get a couple of retries
// with backoff, honouring Retry-After. A 403 is a site's answer, not a fault, so it is not retried.
const HOST_GAP = Number(process.env.FW_HOST_GAP_MS ?? 1500);
const RETRY_STATUS = new Set([429, 502, 503, 504]);
const RETRY_ERROR = /ECONNRESET|EAI_AGAIN|UND_ERR_SOCKET|EPIPE/;
const nextSlot = new Map();

export async function waitTurn(host, gap = HOST_GAP) {
  if (!gap) return;
  const now = Date.now();
  const at = Math.max(now, nextSlot.get(host) || 0);
  nextSlot.set(host, at + gap);
  if (at > now) await sleep(at - now);
}

export function retryDelay(attempt, retryAfter, now = Date.now()) {
  if (retryAfter) {
    const secs = Number(retryAfter);
    const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(retryAfter) - now;
    if (Number.isFinite(ms) && ms >= 0) return ms;
  }
  return 2000 * 2 ** attempt + Math.floor(Math.random() * 1000);
}

async function fetchOnce(url, timeout, accept) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { headers: { 'user-agent': UA, accept }, redirect: 'follow', signal: ctrl.signal });
    const type = res.headers.get('content-type') || '';
    const retryAfter = res.headers.get('retry-after');
    if (!res.ok) { res.body?.cancel?.().catch(() => {}); return { ok: false, status: res.status, url: res.url, type, body: '', retryAfter }; }
    if (!/text|xml|json|html/i.test(type)) { res.body?.cancel?.().catch(() => {}); return { ok: false, status: res.status, url: res.url, type, body: '' }; }
    const body = (await res.text()).slice(0, 2_000_000);
    return { ok: true, status: res.status, url: res.url, type, body };
  } catch (err) {
    return { ok: false, status: 0, url, type: '', body: '', error: String(err?.cause?.code || err?.name || err) };
  } finally {
    clearTimeout(timer);
  }
}

export async function get(url, { timeout = 15000, accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', gap = HOST_GAP, retries = 2, maxWait = 30000 } = {}) {
  let host;
  try { host = new URL(url).host; } catch { return { ok: false, status: 0, url, type: '', body: '', error: 'bad url' }; }
  for (let attempt = 0; ; attempt++) {
    await waitTurn(host, gap);
    const res = await fetchOnce(url, timeout, accept);
    const again = RETRY_STATUS.has(res.status) || (res.status === 0 && RETRY_ERROR.test(res.error || ''));
    if (!again || attempt >= retries) { delete res.retryAfter; return res; }
    const wait = retryDelay(attempt, res.retryAfter);
    if (wait > maxWait) { delete res.retryAfter; return res; } // "come back tomorrow": do that
    await sleep(wait);
  }
}

// Run `fn` over `items` with a fixed number of workers. Each firm is a different host,
// so concurrency across firms never stacks requests on one server.
export async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch (err) { out[i] = { error: String(err) }; }
    }
  }));
  return out;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- robots.txt ----------

export function parseRobots(text) {
  const groups = [];
  let cur = null, lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if ((key === 'disallow' || key === 'allow') && cur) {
      if (val) cur.rules.push({ allow: key === 'allow', path: val });
      lastWasAgent = false;
    } else lastWasAgent = false;
  }
  const group = groups.find((g) => g.agents.includes('gppulsebot')) || groups.find((g) => g.agents.includes('*'));
  const rules = group ? group.rules : [];
  return (path) => {
    let best = null;
    for (const r of rules) {
      const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
      if (re.test(path) && (!best || r.path.length > best.path.length)) best = r;
    }
    return !best || best.allow;
  };
}

const robotsCache = new Map();
export async function allowed(url) {
  const u = new URL(url);
  if (!robotsCache.has(u.origin)) {
    const res = await get(u.origin + '/robots.txt', { timeout: 8000, accept: 'text/plain,*/*' });
    // No robots file, or one that is really an HTML page, means no restrictions.
    robotsCache.set(u.origin, res.ok && !/<html/i.test(res.body) ? parseRobots(res.body) : () => true);
  }
  return robotsCache.get(u.origin)(u.pathname + u.search);
}

// ---------- parsing ----------

const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
const NEWS_WORDS = /\b(news|press|media|announcements?|insights?|updates?|newsroom|in the news|what'?s new|recent transactions?)\b/i;
const NEWS_PATH = /\/(news|press|press-releases?|media|newsroom|news-and-insights|news-insights|insights|announcements|updates|whats-new|latest|blog)(\/|$|-)/i;
const SKIP_PATH = /\.(pdf|jpe?g|png|gif|svg|zip|mp4|docx?|xlsx?|pptx?)(\?|$)|^(mailto|tel|javascript):/i;

export const sameSite = (a, b) => {
  const strip = (h) => h.replace(/^www\./, '');
  try { return strip(new URL(a).hostname) === strip(new URL(b).hostname); } catch { return false; }
};

export function parseDate(text) {
  if (!text) return null;
  const t = clean(text);
  const m =
    t.match(/\b\d{4}-\d{2}-\d{2}(?!\d)/) ||
    t.match(/\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4})\b/i) ||
    t.match(/\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?,?\s+\d{4})\b/i) ||
    t.match(/\b(\d{1,2}\/\d{1,2}\/\d{4})\b/) ||
    t.match(/\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4})\b/i);
  if (!m) return null;
  const raw = m[0].replace(/\bSept\b/i, 'Sep').replace(/(\w)\.(\s)/, '$1$2');
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw + 'T12:00:00Z' : raw + ' 12:00:00 UTC');
  if (isNaN(d) || d.getUTCFullYear() < 2000 || d > new Date(Date.now() + 3 * 864e5)) return null;
  return d.toISOString().slice(0, 10);
}

// Everything discovery needs from a firm's home page.
export function scanHome(html, baseUrl) {
  const $ = cheerio.load(html);
  const abs = (href) => { try { return new URL(href, baseUrl).href.split('#')[0]; } catch { return null; } };
  const feeds = [], newsPages = new Map(), linkedin = new Set();

  $('link[rel="alternate"]').each((_, el) => {
    const type = ($(el).attr('type') || '').toLowerCase(), href = abs($(el).attr('href'));
    if (href && /(rss|atom)\+xml/.test(type) && !/comments/i.test(href)) feeds.push(href);
  });

  $('a[href]').each((_, el) => {
    const href = abs($(el).attr('href'));
    if (!href || SKIP_PATH.test(href)) return;
    const text = clean($(el).text());
    const li = href.match(/^https?:\/\/(?:[a-z]+\.)?linkedin\.com\/(company|school|showcase)\/([^/?#]+)/i);
    if (li) { linkedin.add(`https://www.linkedin.com/${li[1].toLowerCase()}/${li[2]}`); return; }
    if (!sameSite(href, baseUrl)) return;
    const path = new URL(href).pathname;
    if (path === '/' || path.split('/').filter(Boolean).length > 2) return;
    let score = 0;
    if (NEWS_PATH.test(path)) score += 2;
    if (text.length <= 40 && NEWS_WORDS.test(text)) score += 2;
    if (/press|news/i.test(path + ' ' + text)) score += 1;
    if (/portfolio|team|contact|careers?|about|privacy|terms|login/i.test(path)) score -= 3;
    if (score >= 2 && (newsPages.get(href) || 0) < score) newsPages.set(href, score);
  });

  // Newsletter / mailing-list signup detection.
  const lower = html.toLowerCase();
  const providers = [
    ['Mailchimp', /list-manage\.com|mc-embedded-subscribe|mailchimp/], ['HubSpot', /hsforms|hs-form|hubspot/],
    ['Constant Contact', /constantcontact|ctctcdn/], ['Campaign Monitor', /createsend|cmail\d*\.com/],
    ['ActiveCampaign', /activehosted|activecampaign/], ['Klaviyo', /klaviyo/], ['Pardot', /pardot|pi\.pardot/],
    ['Substack', /substack\.com/], ['Beehiiv', /beehiiv/], ['Mailerlite', /mailerlite/],
  ];
  const provider = (providers.find(([, re]) => re.test(lower)) || [null])[0];
  const signupText = /(join|sign up for|subscribe to)\s+(our|the)\s+(mailing list|newsletter|email list|updates|distribution list|insights)|stay (informed|connected|up to date)|newsletter sign ?up|email updates/i;
  let signup = null;
  $('form').each((_, el) => {
    if (signup) return;
    const f = $(el);
    const hasEmail = f.find('input[type="email"], input[name*="email" i], input[placeholder*="email" i]').length > 0;
    const hasPassword = f.find('input[type="password"]').length > 0;
    const isSearch = f.find('input[type="search"]').length > 0 || /search/i.test(f.attr('role') || '');
    const hasMessage = f.find('textarea').length > 0; // contact forms
    if (!hasEmail || hasPassword || isSearch || hasMessage) return;
    const context = clean(f.text() + ' ' + f.prevAll().slice(0, 2).text() + ' ' + f.parent().children('h1,h2,h3,h4,h5,p,label').text());
    if (signupText.test(context) || provider || /subscribe|sign ?up|join/i.test(context)) {
      signup = { page: baseUrl, provider, action: abs(f.attr('action') || '') };
    }
  });
  if (!signup) {
    $('a[href]').each((_, el) => {
      if (signup) return;
      const text = clean($(el).text());
      if (text.length <= 50 && /^(subscribe|sign ?up|join (our|the) (mailing|email) list|newsletter( sign ?up)?|email (alerts|updates))$/i.test(text)) {
        const href = abs($(el).attr('href'));
        if (href && !SKIP_PATH.test(href)) signup = { page: href, provider, action: null };
      }
    });
  }

  const pages = [...newsPages.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).map(([u]) => u);
  return { feeds: [...new Set(feeds)], newsPages: pages.slice(0, 3), linkedin: [...linkedin], signup };
}

// Pull headline links off a news/press listing page. Works without per-site selectors:
// a headline is a same-site link with sentence-length text that isn't site navigation.
export function extractItems(html, pageUrl) {
  const $ = cheerio.load(html);
  $('nav, header, footer, script, style, noscript, form, [role="navigation"], .menu, .nav, .footer, .header, .pagination, .breadcrumb').remove();
  const pagePath = new URL(pageUrl).pathname.replace(/\/$/, '');
  const items = new Map();

  $('a[href]').each((_, el) => {
    let href;
    try { href = new URL($(el).attr('href'), pageUrl).href.split('#')[0]; } catch { return; }
    if (SKIP_PATH.test(href)) return;
    const external = !sameSite(href, pageUrl);
    const path = new URL(href).pathname.replace(/\/$/, '');
    if (!external && (path === pagePath || path === '' || /\/(page|category|tag|author)\/[^/]*$/i.test(path) || /\/page\/\d+$/i.test(path))) return;

    const a = $(el);
    // Prefer a heading inside or wrapping the link; fall back to the link text.
    let title = clean(a.find('h1,h2,h3,h4,h5').first().text()) || clean(a.closest('h1,h2,h3,h4,h5').text()) || clean(a.text());
    const box = a.closest('article, li, .post, .card, .item, .entry, .news-item, [class*="news"], [class*="press"], [class*="post"]').first();
    if (/^(read more|continue reading|learn more|view|more|read article|read the (article|release)|press release|download)\b/i.test(title) || title.length < 25) {
      const alt = clean(box.find('h1,h2,h3,h4,h5').first().text());
      if (alt.length >= 25) title = alt; else return;
    }
    title = title.replace(/\s*(continue reading|read more|learn more)\s*$/i, '').trim();
    // Some sites put the date inside the link text ("May 1, 2018 Firm Invests in ..."). That date
    // is the item's own, so it wins over anything else found nearby, and comes off the headline.
    const lead = title.match(/^((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})\s*[-–—|:]?\s*/i);
    const titleDate = lead ? parseDate(lead[1]) : null;
    if (lead) title = title.slice(lead[0].length).trim();
    if (title.length < 25 || title.length > 300 || title.split(' ').length < 4) return;
    // External links only count if they look like press coverage of a transaction.
    if (external && !/prnewswire|businesswire|globenewswire|newswire|accesswire|pehub|wsj\.com|bizjournals/i.test(href)) return;

    const scope = box.length ? box : a.parent();
    const date = titleDate || parseDate(scope.find('time').attr('datetime')) || parseDate(scope.find('time, .date, [class*="date"]').first().text()) || parseDate(clean(scope.text()).replace(title, ' ').slice(0, 200)) || parseDate(href.match(/\/(20\d{2})\/(\d{2})\/(\d{2})\//)?.slice(1).join('-'));
    const prev = items.get(href);
    if (!prev || (!prev.date && date)) items.set(href, { url: href, title, date });
  });
  return [...items.values()].slice(0, 60);
}

export function parseFeed(xml) {
  let doc;
  try { doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', processEntities: true, htmlEntities: true }).parse(xml); } catch { return []; }
  const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
  const txt = (v) => clean(typeof v === 'object' && v ? v['#text'] ?? '' : String(v ?? '')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const out = [];
  for (const it of arr(doc?.rss?.channel?.item)) {
    const d = new Date(txt(it.pubDate || it['dc:date']));
    out.push({ url: txt(it.link) || txt(it.guid), title: txt(it.title), date: isNaN(d) ? null : d.toISOString().slice(0, 10), summary: txt(it.description).slice(0, 500), source: txt(it.source) });
  }
  for (const e of arr(doc?.feed?.entry)) {
    const link = arr(e.link).find((l) => !l['@rel'] || l['@rel'] === 'alternate') || arr(e.link)[0];
    const d = new Date(txt(e.published || e.updated));
    out.push({ url: link?.['@href'] || txt(link), title: txt(e.title), date: isNaN(d) ? null : d.toISOString().slice(0, 10), summary: txt(e.summary || e.content).slice(0, 500), source: '' });
  }
  return out.filter((i) => i.url && i.title);
}

export const looksLikeFeed = (res) => res.ok && /<(rss|feed)[\s>]/i.test(res.body.slice(0, 2000));

// ---------- other machine-readable sources ----------
// Many firm sites have no RSS link but still publish a list of their posts somewhere a program
// can read: the WordPress REST API, or an XML sitemap. Both are published for exactly this use.

export const WP_POSTS = '/wp-json/wp/v2/posts?per_page=20&_fields=link,title,date,excerpt';
const stripTags = (s) => clean(String(s ?? '').replace(/<[^>]+>/g, ' ').replace(/&#8217;|&rsquo;/g, "'").replace(/&#8211;|&ndash;/g, '-').replace(/&#038;|&amp;/g, '&').replace(/&#8220;|&#8221;|&quot;/g, '"').replace(/&nbsp;|&#160;/g, ' '));

export function parseWpPosts(body) {
  let rows;
  try { rows = JSON.parse(body); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => ({
    url: r?.link, title: stripTags(r?.title?.rendered ?? r?.title),
    date: r?.date && !isNaN(new Date(r.date)) ? new Date(r.date).toISOString().slice(0, 10) : null,
    summary: stripTags(r?.excerpt?.rendered ?? '').slice(0, 500),
  })).filter((i) => typeof i.url === 'string' && /^https?:/.test(i.url) && i.title);
}

// A headline from a URL slug: /news/acme-capital-acquires-widget-co/ -> "Acme Capital Acquires Widget Co".
// Crude, but enough to classify; the crawl fetches the article itself for anything it queues.
export function titleFromSlug(url) {
  let seg;
  try { seg = decodeURIComponent(new URL(url).pathname.replace(/\/$/, '').split('/').pop() || ''); } catch { return ''; }
  seg = seg.replace(/\.(html?|php|aspx?)$/i, '').replace(/^\d{4}-\d{2}-\d{2}-/, '');
  if (!/[a-z]/i.test(seg) || /^\d+$/.test(seg)) return '';
  return seg.split(/[-_]+/).filter(Boolean).map((w) => (/^(llc|lp|inc|ii|iii|iv|vi?|ceo|cfo|coo)$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ');
}

const ARTICLE_SITEMAP = /post|news|press|article|blog|insight|announcement/i;
const xml = () => new XMLParser({ ignoreAttributes: true, processEntities: true });

// Returns { items } for a sitemap of pages, or { children } for a sitemap index.
// Only article-like URLs count, unless the sitemap itself is the posts sitemap.
export function parseSitemap(body, sitemapUrl) {
  let doc;
  try { doc = xml().parse(body); } catch { return { items: [], children: [] }; }
  const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
  const children = arr(doc?.sitemapindex?.sitemap).map((s) => String(s?.loc ?? '').trim()).filter(Boolean);
  const all = ARTICLE_SITEMAP.test(new URL(sitemapUrl).pathname);
  const items = [];
  for (const u of arr(doc?.urlset?.url)) {
    const loc = String(u?.loc ?? '').trim();
    if (!loc || SKIP_PATH.test(loc)) continue;
    let path; try { path = new URL(loc).pathname; } catch { continue; }
    const deep = path.replace(/\/$/, '').split('/').filter(Boolean).length >= 2;
    if (!all && !(NEWS_PATH.test(path) && deep)) continue;
    const title = titleFromSlug(loc);
    if (title.split(' ').length < 3) continue;
    const date = u?.lastmod ? parseDate(String(u.lastmod)) : null;
    items.push({ url: loc, title, date });
  }
  items.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return { items: items.slice(0, 300), children };
}

export const sourceKind = (url) => (/\/wp-json\//.test(url) ? 'wp' : /sitemap[^/]*\.xml/i.test(url) ? 'sitemap' : 'feed');

// Read whatever kind of source feed_url points at. Returns null if it could not be read.
export async function readSource(url) {
  const kind = sourceKind(url);
  if (kind === 'wp') {
    const res = await get(url, { accept: 'application/json' });
    return res.ok ? parseWpPosts(res.body) : null;
  }
  const res = await get(url, { accept: 'application/rss+xml,application/atom+xml,application/xml,text/xml,*/*' });
  if (kind === 'sitemap') return res.ok && /<(urlset|sitemapindex)[\s>]/i.test(res.body.slice(0, 3000)) ? parseSitemap(res.body, res.url).items : null;
  return looksLikeFeed(res) ? parseFeed(res.body) : null;
}

// ---------- JavaScript-rendered sites ----------
// A few firm sites send an empty shell and build the page in the browser. For those only, the
// page is rendered in headless Chromium (if Playwright is installed). Same user agent, same
// robots rules, same per-host spacing. Never used to get past a block: a 403 stays a 403.

export function looksJsRendered(html) {
  const $ = cheerio.load(html);
  const links = $('a[href]').length;
  const scripts = $('script').length;
  $('script, style, noscript').remove();
  const text = clean($('body').text()).length;
  const shell = /<div id="(root|app|__next|__nuxt|___gatsby)"[^>]*>\s*<\/div>|ng-version=|data-server-rendered/i.test(html);
  return shell || (links < 8 && scripts >= 3) || (text < 400 && scripts >= 5);
}

let browser = null;
export async function render(url, { timeout = 25000 } = {}) {
  let pw;
  try { pw = await import('playwright'); } catch { return { ok: false, status: 0, url, type: '', body: '', error: 'playwright not installed' }; }
  try { browser ||= pw.chromium.launch(process.env.FW_CHROME_PATH ? { executablePath: process.env.FW_CHROME_PATH } : {}); await browser; } catch (err) { browser = null; return { ok: false, status: 0, url, type: '', body: '', error: `no browser (${String(err).slice(0, 80)})` }; }
  await waitTurn(new URL(url).host);
  const ctx = await (await browser).newContext({ userAgent: UA });
  try {
    const page = await ctx.newPage();
    await page.route('**/*', (r) => (/^(image|media|font)$/.test(r.request().resourceType()) ? r.abort() : r.continue()));
    const resp = await page.goto(url, { waitUntil: 'networkidle', timeout });
    const status = resp?.status() ?? 0;
    const body = (await page.content()).slice(0, 2_000_000);
    return { ok: !!resp && resp.ok(), status, url: page.url(), type: 'text/html', body, rendered: true };
  } catch (err) {
    return { ok: false, status: 0, url, type: '', body: '', error: String(err?.name || err).slice(0, 80) };
  } finally {
    await ctx.close().catch(() => {});
  }
}
export async function closeRenderer() { if (browser) { const b = await browser.catch(() => null); browser = null; await b?.close().catch(() => {}); } }

// ---------- classification ----------

const RULES = [
  ['fund', /\b(final clos(e|ing)|first clos(e|ing)|closes? (its |on )?(\w+ ){0,4}fund|fund (i{1,3}|iv|v|vi{0,3}|ix|x|\d+)\b.*\b(clos|rais)|raises? \$[\d.,]+ ?(m|mm|million|b|bn|billion)\b.*\bfund|oversubscribed|hard cap|continuation (fund|vehicle))/i],
  ['exit', /\b(sale of|sells?|sold|exits?|exited|divest(s|ed|iture)?|completes? (the )?(sale|exit)|agree[sd]? to sell|realization|successful exit)\b/i],
  ['add_on', /\b(add-?on|bolt-?on|tuck-?in|portfolio company)\b|[’']s? (the )?[A-Z][\w&.\- ]{2,50} (acquires?|completes? acquisition|partners? with|merges? with|adds)\b|\b(backed|supported)\b.*\b(acquires?|acquisition)\b/i],
  ['platform', /\b(acquires?|acquired|acquisition of|completes? (the )?acquisition|invests? in|investment in|makes? (a )?(majority|strategic|growth|minority)? ?investment|recapitaliz(es|ation|ed)|partners? with|partnership with|majority (stake|investment|interest)|buys?|to acquire|forms? new platform|new platform|launches? .* platform|merges? with)\b/i],
  ['people', /\b(promot(es|ed|ion|ions)|joins?|joined|names?|named|appoints?|appointed|hires?|hired|welcomes?|adds? .* (to (its )?team|as)|elevat(es|ed)|new (partner|principal|managing director|vice president|operating partner|cfo|ceo|chief)|year-?end promotions|team (update|expansion|additions?))\b/i],
];

export function classify(title, summary = '') {
  const text = `${title} ${summary}`.slice(0, 600);
  for (const [kind, re] of RULES) {
    // People news often mentions deals in the summary; decide those on the headline alone.
    if (kind === 'people') { if (re.test(title) && /\b(partner|principal|managing director|director|vice president|vp|associate|analyst|cfo|ceo|coo|chief|officer|president|chairman|advisor|team|promotions?)\b/i.test(title)) return kind; continue; }
    if (re.test(kind === 'add_on' ? title : text)) {
      if (kind === 'exit' && /\b(acquires?|acquisition of)\b/i.test(title) && !/\b(sale|sells?|sold|exit)/i.test(title)) continue;
      return kind;
    }
  }
  return 'other';
}

export const RELEVANT = new Set(['platform', 'add_on', 'exit', 'fund', 'people']);

// Whole-phrase firm-name matcher for wire feeds. Names that are also ordinary words or
// very short only count next to a private-equity cue, to keep false matches out.
export function nameMatcher(firms) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const entries = firms.map((f) => {
    const words = f.name.trim().split(/\s+/);
    const weak = words.length === 1 || f.name.length < 9 || !/(capital|partners|equity|group|holdings|investments?|ventures|management|advisors|associates|industries|fund|company|&)/i.test(f.name);
    return { firm: f, weak, re: new RegExp(`(^|[^A-Za-z0-9])${esc(f.name).replace(/\\?&/g, '(&|and)').replace(/\s+/g, '\\s+')}([^A-Za-z0-9]|$)`, weak ? '' : 'i') };
  });
  const cue = /private equity|investment firm|portfolio company|buyout|middle[- ]market|backed by|family office|private investment/i;
  return (text) => entries.filter((e) => e.re.test(text) && (!e.weak || cue.test(text))).map((e) => e.firm);
}

export const itemKey = (firmSlug, title) => `${firmSlug}|${title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 12).join(' ')}`;

// ---------- tombstones (advisor and lender "closed transactions" pages) ----------

const DEAL_RE = /\b(has|have) been (acquired|sold|recapitalized)|\b(was|were) (acquired|sold|recapitalized)|\bacquired by\b|\bsold to\b|\bsale (of|to)\b|\brecapitaliz|\bportfolio company of\b|\bmerged with\b|\bmerger with\b|\bacquisition of\b|\bhas acquired\b|\bhas (completed|received|closed|partnered)\b|\b(investment|financing|refinancing|credit facility|unitranche|senior debt|growth capital|majority investment|minority investment) (from|by|for|to|in)\b|\b(sell|buy)-?side advis|\badvis[eo]r to\b|\bled by\b|\bagent\b.*\b(acquisition|buyout|recapitalization)\b/i;

const fnv = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

// A tombstone is a small repeated block ("Acme has been acquired by Beta, a portfolio company
// of Gamma"). They often have no link of their own and use logos for the names, so image alt
// text is folded into the wording and each block gets a stable address derived from its text.
export function extractTombstones(html, pageUrl) {
  const $ = cheerio.load(html);
  $('nav, header, footer, script, style, noscript, form, [role="navigation"], .menu, .nav, .footer, .header, .pagination, .breadcrumb').remove();
  $('img[alt]').each((_, el) => { const alt = clean($(el).attr('alt')).replace(/\s*logo\s*$/i, ''); if (alt.length >= 2 && alt.length <= 80) $(el).replaceWith(` ${alt} `); });
  // Block elements run together once tags are stripped; keep a space between them.
  $('p, div, li, h1, h2, h3, h4, h5, h6, span, td, br, figcaption').each((_, el) => { $(el).append(' '); });
  const out = new Map();
  const taken = new Set();
  const says = (node) => { const t = clean($(node).text()); return t.length >= 25 && t.length <= 320 && DEAL_RE.test(t); };
  for (const el of $('body *').toArray().slice(0, 6000)) {
    if (taken.has(el) || !says(el)) continue;
    const text = clean($(el).text());
    if (/\b(we|our|us)\b/i.test(text)) continue; // prose about the firm, not a transaction
    // Several deal statements inside means this is the grid, not a tombstone; go deeper.
    if ($(el).children().toArray().filter(says).length >= 2) continue;
    $(el).find('*').each((_, d) => { taken.add(d); });
    let url = null;
    const a = el.tagName === 'a' ? $(el) : $(el).find('a[href]').first().length ? $(el).find('a[href]').first() : $(el).closest('a[href]');
    if (a.length) { try { const u = new URL(a.attr('href'), pageUrl).href.split('#')[0]; if (sameSite(u, pageUrl) && u.replace(/\/$/, '') !== pageUrl.replace(/\/$/, '') && !SKIP_PATH.test(u)) url = u; } catch { /* no usable link */ } }
    // Some pages run several one-line deals together in one block; give each its own entry.
    const sentences = text.split(/(?<=[a-z)]\.)\s+(?=[A-Z0-9])/).filter((p) => p.length >= 25 && DEAL_RE.test(p));
    const parts = sentences.length >= 2 ? sentences : [text];
    for (const part of parts) {
      const title = part.replace(/\s*(view (details|transaction|case study)|read more|learn more|details)\s*$/i, '').slice(0, 220);
      const key = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const address = url && parts.length === 1 ? url : `${pageUrl.split('#')[0]}#t-${fnv(key)}`;
      if (![...out.values()].some((o) => o.key === key)) out.set(address, { url: address, title, date: parseDate(part.match(/\b(20\d{2}-\d{2}-\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4})\b/i)?.[0]), key });
    }
  }
  return [...out.values()].map(({ key, ...rest }) => rest).slice(0, 200);
}

// The same deals read from a page's text instead of its markup. A rendered page handed back
// as cleaned HTML can lose the blocks extractTombstones looks for; its text still has one deal
// to a line. Links and images are reduced to their words first, so a logo's alt text counts.
export function extractTombstonesText(text, pageUrl) {
  const page = pageUrl.split('#')[0];
  const out = new Map();
  const lines = String(text || '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, ' $1 ').replace(/\[([^\]]*)\]\([^)]*\)/g, ' $1 ')
    .split(/\n\s*\n|\n(?=[#>*\-|])/).map((l) => clean(l.replace(/^[#>*\-|\s]+/, '').replace(/[*_`|]+/g, ' ').replace(/\s*logo\b/gi, '')));
  for (const line of lines) {
    if (line.length < 25 || line.length > 320 || !DEAL_RE.test(line) || /\b(we|our|us)\b/i.test(line)) continue;
    const title = line.replace(/\s*(view (details|transaction|case study)|read more|learn more|details)\s*$/i, '').slice(0, 220);
    const key = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if ([...out.values()].some((o) => o.key === key)) continue;
    const url = `${page}#t-${fnv(key)}`;
    out.set(url, { url, title, date: parseDate(line.match(/\b(20\d{2}-\d{2}-\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4})\b/i)?.[0]), key });
  }
  return [...out.values()].map(({ key, ...rest }) => rest).slice(0, 200);
}

// Many banks post each closed deal as a picture of the tombstone, with no words on the page at
// all. The picture cannot be read here, but its file name carries the company
// ("World-Group-Tombstone-for-Website.png"), the upload folder carries the month it was posted
// (/uploads/2026/06/), and the card usually links to the announcement. That is enough to know
// a deal closed and where to read about it. `ref` is that link; `month` is YYYY-MM or null.
const TOMB_IMG = /tombstone|transaction|closed[-_ ]?deal|deal[-_ ]?announce/i;
const IMG_NOISE = /^(tombstone|tombstones|transaction|transactions|for|the|website|web|site|final|new|updated|update|copy|logo|image|img|deal|announcement|closed|scaled|rev|revised|version|v|thumb|thumbnail|small|large|sm|lg|png|jpg|jpeg|webp)$/i;
export function imageDealName(src) {
  let file;
  try { file = decodeURIComponent(new URL(src, 'https://x.invalid/').pathname.split('/').pop() || ''); } catch { return null; }
  const words = file.replace(/\.(png|jpe?g|webp|gif|avif)$/i, '').replace(/-\d{2,4}x\d{2,4}$/, '').split(/[-_\s.]+/)
    .filter((w) => w && !IMG_NOISE.test(w) && !/^\d+$/.test(w) && !/^v\d+$/i.test(w) && !/^[a-f0-9]{8,}$/i.test(w));
  const name = words.map((w) => (/[a-z]/.test(w) && /[A-Z]/.test(w)) || w.length <= 3 ? w : w[0].toUpperCase() + w.slice(1)).join(' ').trim();
  return name.length >= 3 && name.length <= 60 && /[a-z]/i.test(name) ? name : null;
}
const imageMonth = (src) => { const m = String(src).match(/\/(20\d{2})\/(0[1-9]|1[0-2])\//); return m ? `${m[1]}-${m[2]}` : null; };

function imageTombstone(fig, pageUrl, out) {
  const { src, alt = '', hint = '', href = null } = fig;
  if (!src || /^data:/i.test(src) || !TOMB_IMG.test(`${src} ${alt} ${hint}`)) return;
  const name = clean(alt).replace(/\s*(tombstone|logo)\s*$/i, '').length >= 3 && !TOMB_IMG.test(alt) ? clean(alt).replace(/\s*(tombstone|logo)\s*$/i, '') : imageDealName(src);
  if (!name) return;
  let ref = null;
  if (href) { try { const u = new URL(href, pageUrl); if (/^https?:$/.test(u.protocol) && !SKIP_PATH.test(u.href) && u.href.split('#')[0].replace(/\/$/, '') !== pageUrl.split('#')[0].replace(/\/$/, '')) ref = u.href; } catch { /* no usable link */ } }
  const said = ref ? titleFromSlug(ref).replace(/(\s\d{5,})+$/, '') : null;
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const url = `${pageUrl.split('#')[0]}#t-${fnv(`img ${key}`)}`;
  if (!out.has(url)) out.set(url, { url, title: said && said.length >= 20 ? `${name}: ${said}`.slice(0, 220) : `${name}: transaction closed`, date: null, month: imageMonth(src), ref, image: true });
}

export function extractImageTombstones(html, pageUrl) {
  const $ = cheerio.load(html);
  $('nav, header, footer, script, style, noscript, form, [role="navigation"], .menu, .nav, .footer, .header').remove();
  const out = new Map();
  $('img').each((_, el) => {
    const img = $(el);
    const src = [img.attr('data-src'), img.attr('data-lazy-src'), (img.attr('srcset') || img.attr('data-srcset') || '').split(/[\s,]+/)[0], img.attr('src')].find((v) => v && !/^data:/i.test(v));
    if (!src) return;
    // A logo inside a tombstone that is written out in words is part of that deal, not a deal of its own.
    for (let up = img.parent(), n = 0; up.length && n < 3 && up[0].tagName !== 'body'; up = up.parent(), n++) {
      const t = clean(up.text());
      if (t.length >= 25 && t.length <= 320 && DEAL_RE.test(t)) return;
    }
    // The card is the largest block around the picture that holds no other picture.
    let card = img;
    for (let up = img.parent(), n = 0; up.length && n < 4 && up.find('img').length === 1 && up[0].tagName !== 'body'; up = up.parent(), n++) card = up;
    const hint = [card.attr('class'), img.attr('class'), img.parent().attr('class')].filter(Boolean).join(' ');
    const a = img.closest('a[href]').length ? img.closest('a[href]') : card.find('a[href]').first();
    let abs = null; try { abs = new URL(src, pageUrl).href; } catch { return; }
    imageTombstone({ src: abs, alt: img.attr('alt') || '', hint, href: a.length ? a.attr('href') : null }, pageUrl, out);
  });
  return [...out.values()].slice(0, 200);
}

/** The same from a page's text form: a picture, then (optionally) the link that follows it. */
export function extractImageTombstonesText(text, pageUrl) {
  const out = new Map();
  const re = /!\[([^\]]*)\]\(([^)\s]+)[^)]*\)(?:\s*\n?\s*\[[^\]]*\]\(([^)\s]+)[^)]*\))?/g;
  for (const m of String(text || '').matchAll(re)) imageTombstone({ src: m[2], alt: m[1], href: m[3] || null }, pageUrl, out);
  return [...out.values()].slice(0, 200);
}

// ---------- rendering through Apify ----------
// Some transaction pages draw their deals with script after the page loads. Apify's Web Fetch
// loads the page in a browser on its side and returns what a visitor would see. It is used
// only on pages that already answered our own crawler: a page that refused us is left alone,
// and robots.txt is checked by the caller exactly as for a plain read.
export const APIFY_FETCH = 'https://web-fetch.apify.actor/';
export async function apifyFetch(url, { token = process.env.APIFY_TOKEN, wait = 4000, timeout = 90000, fetchImpl = fetch } = {}) {
  if (!token) return { ok: false, status: 0, url, type: '', body: '', error: 'APIFY_TOKEN not set' };
  try {
    const res = await fetchImpl(APIFY_FETCH, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ url, formats: ['html', 'markdown'], wait }), signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) return { ok: false, status: res.status, url, type: '', body: '', error: `apify http ${res.status}` };
    const j = await res.json();
    const status = Number(j?.fetch?.httpStatusCode ?? 0);
    const body = String(j?.html || '').slice(0, 2_000_000), markdown = String(j?.markdown || '').slice(0, 500_000);
    return { ok: status >= 200 && status < 300 && Boolean(body || markdown), status, url: j?.fetch?.loadedUrl || j?.url || url, type: 'text/html', body, markdown, rendered: true, via: 'apify' };
  } catch (err) {
    return { ok: false, status: 0, url, type: '', body: '', error: String(err?.name || err).slice(0, 80) };
  }
}

// ---------- portfolio pages ----------

const NOT_A_COMPANY = /^(portfolio|current|realized|exited|active|prior|past|all|view|learn|read|more|industr|sector|filter|our|home|about|team|contact|news|investments?|companies|status|website|visit|search|menu|close|back|next|previous|select|show|load|see|click|skip|privacy|terms|careers?|login|log in|subscribe|follow|share|linkedin|twitter|facebook|criteria|strategy|approach|overview|headquarters|year|acquired|invested|sold|platform|add-?on|category|type|fund|page|image|photo|icon|logo|arrow|placeholder)\b/i;

export const normName = (s) => s.toLowerCase().replace(/&amp;/g, '&').replace(/\b(inc|llc|l\.l\.c|corp|corporation|co|company|ltd|lp|holdings|group)\b\.?/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

// Company names on a sponsor's portfolio page: logo alt text, card headings, and links out to
// company sites or to per-company pages. Deliberately broad; the daily comparison is what matters.
export function extractPortfolio(html, pageUrl) {
  const $ = cheerio.load(html);
  $('nav, header, footer, script, style, noscript, form, [role="navigation"], .menu, .nav, .footer, .header, .pagination, .breadcrumb').remove();
  const names = new Map();
  const add = (raw) => {
    const name = clean(raw).replace(/\s*(logo|website|\(opens in a new (tab|window)\))\s*$/i, '').replace(/^logo (of|for)\s+/i, '').trim();
    if (name.length < 2 || name.length > 60 || !/[A-Za-z]/.test(name) || name.split(' ').length > 6 || NOT_A_COMPANY.test(name) || /[.!?:]$/.test(name) || /^\d+$/.test(name)) return;
    // Dates, labels with a colon, bare web addresses and UI text are not company names.
    // Hashed file names and CMS ids ("e28b8c848da2809091cc818d8f") are not companies either.
    if (/^[0-9a-f]{12,}$/i.test(name.replace(/[-_\s]/g, '')) || (/\d/.test(name) && !/\s/.test(name) && name.length >= 14 && (name.match(/\d/g) || []).length >= 4)) return;
    if (/^[-–•|]/.test(name) || /:\s|:\/\/|^www\.|\.(com|net|org|io|co)\b\/?$/i.test(name) || /\b(login|log in|sign in|go to|click|image|exit date|investment date|since \d{4})\b/i.test(name)) return;
    if (/^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+)?(?:\d{1,2},?\s+)?(?:19|20)\d{2}$/i.test(name) || /^q[1-4]\s+(19|20)\d{2}$/i.test(name) || /^funds?(\s+[ivx\d]+)?$/i.test(name)) return;
    const key = normName(name);
    if (key.length >= 2 && !names.has(key)) names.set(key, name);
  };
  const pagePath = new URL(pageUrl).pathname.replace(/\/$/, '');
  $('img[alt]').each((_, el) => add($(el).attr('alt')));
  $('h2, h3, h4, h5').each((_, el) => add($(el).text()));
  $('a[href]').each((_, el) => {
    let u; try { u = new URL($(el).attr('href'), pageUrl); } catch { return; }
    const external = !sameSite(u.href, pageUrl) && !/linkedin|twitter|facebook|instagram|youtube|x\.com|google\.|vimeo/i.test(u.hostname);
    const child = sameSite(u.href, pageUrl) && pagePath && u.pathname.startsWith(pagePath + '/') && u.pathname.replace(/\/$/, '') !== pagePath;
    if (external || child) add($(el).text() || $(el).attr('title') || $(el).attr('aria-label') || '');
  });
  return [...names.values()];
}

// Compare today's portfolio names with the stored ones. Returns what to store and which
// additions are worth showing an editor. A big swing means the page was redesigned or failed
// to load, not that the firm did ten deals overnight.
export function diffPortfolio(oldNames, newNames) {
  if (!oldNames || !oldNames.length) return { store: newNames, added: [], reason: 'baseline' };
  if (newNames.length < Math.max(3, oldNames.length * 0.5)) return { store: oldNames, added: [], reason: 'page looked incomplete; kept previous list' };
  const oldKeys = new Set(oldNames.map(normName));
  const newKeys = new Set(newNames.map(normName));
  const added = newNames.filter((n) => !oldKeys.has(normName(n)));
  const removed = oldNames.filter((n) => !newKeys.has(normName(n)));
  if (!added.length && !removed.length) return { store: oldNames, added: [], reason: 'unchanged' };
  if (added.length > 3 || added.length + removed.length > Math.max(4, oldNames.length * 0.2)) return { store: newNames, added: [], reason: 'large change; treated as a redesign' };
  return { store: newNames, added, removed, reason: 'changed' };
}

// Is this company still named anywhere in the page's text or image labels? Used to confirm a
// removal: the name list comes from headings and cards, and one failed card must not read as a sale.
export function stillOnPage(name, html) {
  const needle = normName(name);
  if (needle.length < 3) return true; // too short to tell; assume it is still there
  const $ = cheerio.load(html);
  $('script, style, noscript').remove();
  const labels = $('img[alt], [title], [aria-label]').map((_, el) => `${$(el).attr('alt') ?? ''} ${$(el).attr('title') ?? ''} ${$(el).attr('aria-label') ?? ''}`).get().join(' ');
  return ` ${normName(`${$.root().text()} ${labels}`)} `.includes(` ${needle} `);
}

// Links on a home page that look like the page we want (by link text or path).
export function findLinks(html, baseUrl, textRe, pathRe) {
  const $ = cheerio.load(html);
  const hits = new Map();
  $('a[href]').each((_, el) => {
    let u; try { u = new URL($(el).attr('href'), baseUrl); } catch { return; }
    const href = u.href.split('#')[0];
    if (!sameSite(href, baseUrl) || SKIP_PATH.test(href) || u.pathname === '/' || u.pathname.split('/').filter(Boolean).length > 2) return;
    const text = clean($(el).text());
    let score = 0;
    if (pathRe.test(u.pathname)) score += 2;
    if (text.length <= 40 && textRe.test(text)) score += 2;
    if (score >= 2 && (hits.get(href) || 0) < score) hits.set(href, score);
  });
  return [...hits.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).map(([u]) => u).slice(0, 4);
}
