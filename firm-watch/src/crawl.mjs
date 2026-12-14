// Daily crawl of the watchlist. For every firm with a known news page or feed, read it,
// ask the database which links are new, pull the text of the new ones and queue them for
// the newsletter's classifier. Also runs a Google News search for the most active firms,
// which catches coverage of firms whose own sites lag or can't be read.
//
//   node src/crawl.mjs [--tier 2] [--limit 50] [--no-gnews] [--gnews-tier 2] [--render] [--dry]
//                      [--phases sites,sweep,gnews,platforms] [--shard 0/4] [--budget-min 100]
//                      [--fresh-hours 5] [--search-fresh-hours 4] [--batch 120]
//
// The run is cut into phases, and each saves its own results as it goes (see plan.mjs):
//   sites      firm news pages, feeds and closed-deal pages, a batch of firms at a time
//   sweep      lower-middle-market phrases in Google News
//   gnews      a Google News search per active firm, and name searches for firms with no site
//   platforms  portfolio-company names in Google News
// --shard reads only that slice of the firms; --fresh-hours skips firms read that recently;
// --budget-min is the clock for the whole run, after which each phase stops and saves.
//
// Firms below the Google News tier that have no news page or feed of their own are searched too,
// a dozen names to a query, so a firm with no readable site still gets its press coverage.
import { appendFile } from 'node:fs/promises';
import * as cheerio from 'cheerio';
import { get, pool, sleep, allowed, extractItems, extractTombstones, parseFeed, looksLikeFeed, classify, RELEVANT, nameMatcher, readSource, sourceKind, render, closeRenderer } from './lib.mjs';
import { api, chunk } from './api.mjs';
import { parseShard, inShard, crawlOrder, notFresh, deadline, giveUp } from './plan.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const daysAgo = (d, now = Date.now()) => (d ? Math.round((now - new Date(d.length === 10 ? d + 'T12:00:00Z' : d)) / 864e5) : null);

const HINT = { platform: 'deal_flow', add_on: 'deal_flow', exit: 'deal_flow', fund: 'fund_tracker', people: 'people_moves' };

// Sort a firm's unseen links into "send to the classifier" and "record as already seen".
// The first time a firm is crawled its whole archive is unseen; only items dated in the
// last `freshDays` are news. After that, anything unseen is news unless it is plainly old
// (a site redesign re-listing old posts) or not about a deal, fund or person.
//
// Undated links are the hard case. One or two new ones on a site we already read are news.
// More than `maxUndated` at once is the back catalogue arriving (a second page of the news
// list, a redesign): Seaport's 2023 deals went out as "this week" that way. Those are recorded
// as seen. A past year in the address (/news/2023/...) settles it for a single link.
export const urlYear = (url) => { const m = String(url || '').match(/\/(20\d{2})(?:\/|-)/); return m ? Number(m[1]) : null; };
export function triage(items, { firstCrawl, freshDays = 10, now = Date.now(), maxUndated = 2 }) {
  const queue = [], seenOnly = [];
  const thisYear = new Date(now).getUTCFullYear();
  const typed = items.map((it) => ({ ...it, kind: it.kind || classify(it.title, it.summary) }));
  const undatedNews = typed.filter((it) => !it.date && RELEVANT.has(it.kind) && (urlYear(it.url) ?? thisYear) >= thisYear).length;
  for (const it of typed) {
    const age = daysAgo(it.date, now);
    const y = urlYear(it.url);
    const stale = age === null && ((y !== null && y < thisYear) || undatedNews > maxUndated);
    const fresh = firstCrawl ? age !== null && age <= freshDays : (age === null ? !stale : age <= freshDays);
    (fresh && RELEVANT.has(it.kind) ? queue : seenOnly).push(it);
  }
  return { queue, seenOnly };
}

export function articleText(html) {
  const $ = cheerio.load(html);
  $('script, style, nav, header, footer, form, aside, noscript').remove();
  const root = $('article').first().length ? $('article').first() : $('main').first().length ? $('main').first() : $('body');
  const paras = root.find('p').map((_, p) => $(p).text().replace(/\s+/g, ' ').trim()).get().filter((p) => p.length > 40);
  const text = paras.join('\n').slice(0, 6000);
  return text.length > 200 ? text : null;
}

async function readFirm(firm) {
  const found = [];
  let failed = 0;
  if (firm.feed_url) {
    const items = (await allowed(firm.feed_url)) ? await readSource(firm.feed_url) : null;
    const via = { feed: 'firm feed', wp: 'firm site (WordPress API)', sitemap: 'firm sitemap' }[sourceKind(firm.feed_url)];
    if (items) found.push(...items.slice(0, sourceKind(firm.feed_url) === 'sitemap' ? 60 : 40).map((i) => ({ ...i, via }))); else failed++;
  }
  if (firm.news_url && !found.length) {
    if (await allowed(firm.news_url)) {
      const shell = /rendered/.test(firm.discovery_note || '') && flag('render');
      const res = shell ? await render(firm.news_url) : await get(firm.news_url);
      if (res.ok) found.push(...extractItems(res.body, res.url).map((i) => ({ ...i, via: 'firm site' }))); else failed++;
    }
  }
  // Advisors and lenders: every block on the closed-transactions page is a deal by definition.
  // With --no-tombstones those pages are left to tombstones.mjs, which runs on its own schedule.
  if (firm.deals_url && !flag('no-tombstones') && (await allowed(firm.deals_url))) {
    const res = await get(firm.deals_url);
    if (res.ok) found.push(...extractTombstones(res.body, res.url).map((i) => { const k = classify(i.title); return { ...i, kind: RELEVANT.has(k) ? k : 'platform', via: 'tombstone' }; })); else failed++;
  }
  return { firm, found, failed: failed > 0 && !found.length };
}

const GNEWS = { accept: 'application/rss+xml,application/xml,text/xml,*/*', gap: 0, retries: 0, timeout: 8000 };

// One search per firm. `clock` is the run's deadline; `onPart` is called with each hundred firms'
// hits so they are saved as the search goes and a run that is cut off keeps what it found.
async function googleNews(firms, { clock, onPart } = {}) {
  const out = [];
  const watch = giveUp();
  let stopped = '', done = 0, part = [];
  await pool(firms, 2, async (firm) => {
    if (stopped) return;
    if (clock?.over(90_000)) { stopped = 'out of time'; return; }
    const q = `"${firm.name}" (acquires OR acquisition OR "invests in" OR recapitalization OR promotes OR "private equity") when:5d`;
    const res = await get(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`, GNEWS);
    await sleep(700);
    done++;
    const usable = looksLikeFeed(res);
    if (watch.stop(res, usable)) stopped = res.status === 429 ? 'rate limited' : 'searches are not answering';
    if (usable) {
      const match = nameMatcher([firm]);
      for (const it of parseFeed(res.body).slice(0, 12)) {
        const title = it.title.replace(/\s+-\s+[^-]+$/, '');
        if ((daysAgo(it.date) ?? 99) > 4 || !match(`${title} private equity`).length) continue;
        const kind = classify(title);
        if (RELEVANT.has(kind)) part.push({ ...it, title, kind, firm, via: `Google News${it.source ? ` — ${it.source}` : ''}` });
      }
    }
    if (onPart && (done % 100 === 0) && part.length) { const send = part; part = []; out.push(...send); await onPart(send); }
  });
  if (part.length) { out.push(...part); if (onPart) await onPart(part); }
  console.log(`Google News firm search: ${done} of ${firms.length} firms searched, HTTP ${JSON.stringify(watch.statuses)}, ${out.length} hits${stopped ? ` (stopped: ${stopped})` : ''}`);
  return out;
}

// Firms with no site of their own to read: search a dozen names at a time. A result counts for a
// firm only if the whole name appears in the headline or snippet (short or common-word names also
// need a private-equity cue), so one query can safely cover several firms.
export function nameQueries(firms, size = 12, maxLen = 480) {
  const out = [];
  let cur = [];
  const q = (group) => `(${group.map((f) => `"${f.name.replace(/"/g, '')}"`).join(' OR ')}) when:3d`;
  for (const f of firms) {
    if (cur.length && (cur.length >= size || q([...cur, f]).length > maxLen)) { out.push({ q: q(cur), firms: cur }); cur = []; }
    cur.push(f);
  }
  if (cur.length) out.push({ q: q(cur), firms: cur });
  return out;
}

async function googleNewsBatched(firms, { clock } = {}) {
  const out = [];
  const watch = giveUp();
  const statuses = watch.statuses;
  for (const { q, firms: group } of nameQueries(firms)) {
    if (clock?.over(90_000)) { console.log('Google News name search: out of time, stopping'); break; }
    const res = await get(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`, GNEWS);
    await sleep(900);
    const usable = looksLikeFeed(res);
    if (watch.stop(res, usable)) { console.log('Google News name search: not answering, stopping for this run'); break; }
    if (!usable) continue;
    const match = nameMatcher(group);
    for (const it of parseFeed(res.body).slice(0, 40)) {
      const title = it.title.replace(/\s+-\s+[^-]+$/, '');
      if ((daysAgo(it.date) ?? 99) > 3) continue;
      // No cue added here: with twelve names in one query, a one-word name must earn its match.
      const [firm] = match(`${title} ${it.summary || ''}`);
      if (!firm) continue;
      const kind = classify(title, it.summary);
      if (RELEVANT.has(kind)) out.push({ ...it, title, kind, firm, via: `Google News${it.source ? ` — ${it.source}` : ''}` });
    }
  }
  console.log(`Google News name search for ${firms.length} firms with no site to read: HTTP ${JSON.stringify(statuses)}, ${out.length} hits`);
  return out;
}

// How a non-sponsor source relates to the deals it posts.
export const roleOf = (firm) => firm.source_kind === 'lender' ? { a: 'a middle-market lender', the: 'the lender' }
  : /counsel/i.test(firm.firm_type || '') ? { a: 'a law firm that acts as deal counsel', the: 'legal counsel to one side' }
  : /diligence/i.test(firm.firm_type || '') ? { a: 'an accounting and diligence firm', the: 'a diligence adviser to one side' }
  : { a: 'an M&A advisor', the: 'the advisor' };

// What the classifier is told about an item that came from an advisor's, lender's or law firm's own site.
export const advisorNote = (firm, via) => `\n[Source: ${firm.name}, ${roleOf(firm).a}, from its own ${via === 'tombstone' ? 'list of closed transactions' : 'site'}. ${firm.name} is ${roleOf(firm).the} on the deal, not the buyer. Name the buyer, its private equity owner if any, and the target from the text.]`;

// ---------- platform companies ----------
// Add-ons are announced by the platform, on its own site or in its local paper, and almost never
// by the sponsor. We already hold each sponsor's portfolio list, so every night a fifth of those
// company names is searched for acquisition news. A company comes round once every five days and
// the search looks back seven, so nothing falls between passes.
const GENERIC_NAME = /^(the |a )?(group|holdings|partners|capital|solutions|services|systems|technologies|industries|company|enterprises|international|global|america|american|national|united|premier|summit|apex|pinnacle|alliance|legacy|heritage|frontier|horizon|vertex|catalyst|momentum|elevate|evergreen|keystone|cornerstone|benchmark|landmark)( (group|holdings|partners|solutions|services|systems|company|inc|llc|corp))*\.?$/i;
const DEAL_VERB = /\b(acquir(es|ed|ing)|acquisition|merg(es|ed|er)|add-?on|tuck-?in|joins forces|purchas(es|ed)|buys|bought|expands (with|through)|welcomes)\b/i;
const hash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };

/** The portfolio companies due for a search today: [{ name, firm }], firm being the sponsor. */
export function platformsDue(firms, dayIndex, cycle = 5) {
  const out = [];
  const seen = new Set();
  for (const f of firms) {
    if (!f.watchlist || !Array.isArray(f.portfolio_names)) continue;
    for (const raw of f.portfolio_names) {
      const name = String(raw || '').replace(/\s+/g, ' ').replace(/[,.]? (inc|llc|l\.l\.c|corp|corporation|co|ltd|lp)\.?$/i, '').trim();
      const key = name.toLowerCase();
      // A short or one-common-word name matches half the internet; those are left to the sponsor's own news.
      if (name.length < 6 || name.length > 60 || GENERIC_NAME.test(name) || !/[a-z]/i.test(name) || /["()]/.test(name)) continue;
      if (name.split(' ').length === 1 && name.length < 9) continue;
      if (seen.has(key) || hash(key) % cycle !== dayIndex % cycle) continue;
      seen.add(key);
      out.push({ name, firm: f });
    }
  }
  return out;
}

/** Which of the searched companies a headline is about. Case-sensitive, whole name, with a deal verb. */
export function platformIn(title, group) {
  if (!DEAL_VERB.test(title)) return null;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return group.find((p) => new RegExp(`(^|[^A-Za-z0-9])${esc(p.name).replace(/\s+/g, '\\s+')}([^A-Za-z0-9]|$)`).test(title)) ?? null;
}

export function platformQueries(platforms, size = 10, maxLen = 430) {
  const out = [];
  let cur = [];
  const q = (g) => `(${g.map((p) => `"${p.name}"`).join(' OR ')}) (acquires OR acquired OR acquisition OR merger OR "add-on") when:7d`;
  for (const p of platforms) {
    if (cur.length && (cur.length >= size || q([...cur, p]).length > maxLen)) { out.push({ q: q(cur), group: cur }); cur = []; }
    cur.push(p);
  }
  if (cur.length) out.push({ q: q(cur), group: cur });
  return out;
}

/**
 * Platforms that have already bought something in our tracker: [{ name, firm }]. These are the
 * proven serial acquirers, and they are searched every night, before anything else. `list` is
 * the edge function's `platforms` answer: [{ platform, sponsor, deals, last }]. The firm is the
 * watchlist row for the sponsor when there is one; otherwise a stand-in carrying its name, so
 * the classifier is still told who owns the buyer.
 */
export function trackerPlatforms(list, firms, { maxAgeDays = 540, now = Date.now() } = {}) {
  const key = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const byName = new Map(firms.filter((f) => f.watchlist).map((f) => [key(f.name), f]));
  const out = [], seen = new Set();
  for (const p of [...(list || [])].sort((a, b) => (b.deals ?? 0) - (a.deals ?? 0) || String(b.last || '').localeCompare(String(a.last || '')))) {
    const name = String(p.platform || '').replace(/\s+/g, ' ').replace(/[,.]? (inc|llc|l\.l\.c|corp|corporation|co|ltd|lp)\.?$/i, '').trim();
    if (!p.sponsor || name.length < 5 || name.length > 60 || GENERIC_NAME.test(name) || /["()]/.test(name) || !/[a-z]/.test(name)) continue;
    if (p.last && now - Date.parse(p.last) > maxAgeDays * 864e5) continue;
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const first = String(p.sponsor).split(/\s*;\s*/)[0];
    out.push({ name, firm: byName.get(key(first)) ?? { id: null, name: p.sponsor, watchlist: true, watch_tier: 2, stand_in: true } });
  }
  return out;
}

async function platformSweep(firms, { max = 320, cap = 150, clock, due: given } = {}) {
  const due = given ?? platformsDue(firms, Math.floor(Date.now() / 864e5));
  const queries = platformQueries(due).slice(0, max);
  const out = [];
  const watch = giveUp();
  const statuses = watch.statuses;
  for (const { q, group } of queries) {
    if (clock?.over(90_000)) { console.log('Platform sweep: out of time, stopping'); break; }
    const res = await get(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`, GNEWS);
    await sleep(900);
    const usable = looksLikeFeed(res);
    if (watch.stop(res, usable)) { console.log('Platform sweep: rate limited or not answering, stopping for this run'); break; }
    if (!usable) continue;
    for (const it of parseFeed(res.body).slice(0, 20)) {
      const title = it.title.replace(/\s+-\s+[^-]+$/, '');
      if ((daysAgo(it.date) ?? 99) > 7) continue;
      const hit = platformIn(title, group);
      if (!hit) continue;
      out.push({ ...it, title, kind: 'add_on', firm: hit.firm, platform: hit.name, via: `Google News — ${it.source || 'local press'}` });
    }
  }
  console.log(`Platform sweep: ${due.length} portfolio companies due, ${queries.length} searches, HTTP ${JSON.stringify(statuses)}, ${out.length} hits`);
  const seen = new Set();
  return out.filter((i) => { const k = `${i.platform}|${i.title.toLowerCase().slice(0, 50)}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, cap);
}

// Phrases that only show up in lower-middle-market deal coverage. Local business journals,
// small-town papers and trade sites write these up; the PE trade press mostly does not.
export const SWEEP_QUERIES = [
  '"a portfolio company of" acquires',
  '"a portfolio company of" acquired',
  '"add-on acquisition" private equity',
  '"family-owned" acquired "private equity"',
  '"founder-owned" "private equity" partnership',
  '"recapitalization" "private equity" company',
  '"independent sponsor" acquisition',
  '"lower middle market" acquisition',
  '"strategic partnership with" "private equity firm"',
  '"majority investment" "private equity" company',
  '"growth investment from" private equity',
  '"has been acquired by" "backed by"',
  // Promotions and senior hires. Year-end promotion releases rarely reach the PE trade press.
  '"promoted to partner" "private equity"',
  '"promoted to managing director" "private equity"',
  '"promoted to principal" "private equity"',
  '"announces promotions" "private equity"',
  '"joins as" partner "private equity firm"',
  '"promoted to vice president" "private equity"',
  '"promoted to senior associate" "private equity"',
  '"promoted to director" "private equity firm"',
  '"named partner" "private equity firm"',
  '"promotions" "private equity firm" "vice president" "senior associate"',
  '"joins" "private equity" as "managing director"',
  '"joins" "private equity" as principal',
  // More ways a lower-middle-market deal gets announced, usually by the company, not the sponsor.
  '"has acquired" "a portfolio company of"',
  '"announces acquisition of" "backed by"',
  '"completes acquisition of" "private equity"',
  '"announces the sale of" "private equity"',
  '"has been sold to" "private equity"',
  '"partners with" founders "private equity" investment',
  '"new platform investment" "private equity"',
  // Deal counsel and lenders write up deals the sponsor never announces. On Dec 14, 2026 two
  // deals reached the tracker only through a law firm's note (Sheppard, Latham).
  '"represented" "private equity" "in its acquisition of"',
  '"advised" "private equity" "on its acquisition of"',
  '"represents" OR "advises" "in its investment in" "private equity"',
  '"served as legal counsel to" "private equity" acquisition',
  '"served as exclusive financial advisor to" "private equity"',
  '"provided senior debt" OR "provided financing" "to support" acquisition "private equity"',
  '"unitranche" OR "senior credit facility" "to support the acquisition of" "by"',
  '"announces investment in" "private equity firm"',
  '"completed the recapitalization of"',
  '"served as exclusive financial advisor" acquisition',
  '"acted as exclusive financial advisor" sale',
  '"advised" "on its sale to" "private equity"',
  '"provided senior debt" acquisition "private equity"',
  '"unitranche" "to support" acquisition sponsor',
  '"search fund" acquisition completed',
  '"family office" acquires company majority',
  '"employee-owned" acquired "private equity"',
  // Roll-up sectors where most deals are small and announced only locally or by the platform.
  'acquires HVAC plumbing "backed by" OR "portfolio company"',
  'acquires roofing OR landscaping "backed by" OR "portfolio company"',
  'acquires "pest control" OR "lawn care" "private equity" OR "portfolio company"',
  'acquires dental OR veterinary OR dermatology practice "backed by" OR "portfolio company"',
  'acquires "managed services provider" OR MSP "backed by" OR "portfolio company"',
  'acquires "insurance agency" OR "wealth management" "backed by" OR "portfolio company"',
  'acquires "accounting firm" OR "CPA firm" "private equity"',
  'acquires "precision machining" OR "metal fabrication" "backed by" OR "portfolio company"',
  'acquires packaging OR "specialty distribution" "backed by" OR "portfolio company"',
  'acquires "auto repair" OR "collision" OR "car wash" "backed by" OR "portfolio company"',
  'acquires "fire protection" OR "electrical contractor" OR "mechanical contractor" "backed by" OR "portfolio company"',
  'acquires "environmental services" OR "waste" OR "testing and inspection" "backed by" OR "portfolio company"',
  'acquires "home health" OR "behavioral health" OR "physical therapy" "backed by" OR "portfolio company"',
  'acquires "aerospace" OR "defense" supplier "backed by" OR "portfolio company"',
  'acquires "food manufacturer" OR "food distributor" "backed by" OR "portfolio company"',
  'acquires "logistics" OR "freight" OR "trucking" "backed by" OR "portfolio company"',
  'acquires "staffing" OR "engineering firm" OR "consulting firm" "backed by" OR "portfolio company"',
  'acquires "software" company "backed by" "lower middle market"',
];
const PE_WORDS = /(private equity|portfolio company|capital partners|equity partners|independent sponsor|recapitali[sz]|backed by|investment firm|growth investment|majority investment|add-on)/i;

async function sweep(firm, days = 2, { clock } = {}) {
  const out = [];
  const statuses = {};
  let raw = 0;
  // The original phrases are precise and get 25 results each. The later, broader ones (extra
  // announcement wordings and roll-up sectors) get 12, so the classifier's nightly budget goes
  // to the likeliest items first.
  const BROAD_FROM = SWEEP_QUERIES.indexOf('"has acquired" "a portfolio company of"');
  for (const [qi, q] of SWEEP_QUERIES.entries()) {
    if (clock?.over(90_000)) { console.log('LMM phrase sweep: out of time, stopping'); break; }
    const res = await get(`https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:${days}d`)}&hl=en-US&gl=US&ceid=US:en`, { ...GNEWS, retries: 1 });
    await sleep(900);
    statuses[res.status] = (statuses[res.status] || 0) + 1;
    if (!looksLikeFeed(res)) continue;
    for (const it of parseFeed(res.body).slice(0, BROAD_FROM >= 0 && qi >= BROAD_FROM ? 12 : 25)) {
      raw++;
      const title = it.title.replace(/\s+-\s+[^-]+$/, '');
      if ((daysAgo(it.date) ?? 99) > days + 1) continue;
      if (!PE_WORDS.test(`${title} ${it.summary || ''}`) && !PE_WORDS.test(q)) continue;
      const kind = classify(title, it.summary);
      if (RELEVANT.has(kind) || /acqui|invest|recapitali|partnership/i.test(title)) out.push({ ...it, title, kind: RELEVANT.has(kind) ? kind : 'platform', firm, via: `Google News — ${it.source || 'local press'}` });
    }
  }
  console.log(`LMM phrase sweep: HTTP ${JSON.stringify(statuses)}, ${raw} feed items read`);
  const seen = new Set();
  return out.filter((i) => { const k = i.title.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 260);
}

// What the classifier is told about an item from a platform company's own news page. `focus`
// holds its owner, from data/platforms.json.
export const platformNote = (firm) => `\n[Source: ${firm.name}'s own site. ${firm.focus ? `${firm.name} is a portfolio company of ${firm.focus}; if ${firm.name} is the buyer, this is an add-on with ${firm.name} as the platform and ${firm.focus} as the sponsor. If the text names a different owner, go by the text.` : `${firm.name} is a private-equity-backed company; name its owner only if the text does.`} Anything that is not an acquisition, merger or sale is not a deal.]`;

// One row for the firm-watch edge function. seen_only rows are archive entries: recorded so they
// are never reported as new, and skipped by the classifier.
export const toRow = (i, seen_only) => ({
  firm_id: i.firm.id, url: i.url, title: i.title, seen_only,
  content: seen_only ? null : [i.content || i.summary || i.title, i.firm.watchlist
    ? `\n[Watchlist firm: ${i.firm.name}. Found via ${i.via}.${i.platform ? ` ${i.platform} is a portfolio company of ${i.firm.name}; if it is the buyer, this is an add-on with ${i.platform} as the platform and ${i.firm.name} as the sponsor.` : ''}]`
    : i.firm.source_kind === 'platform' ? platformNote(i.firm)
    : i.firm.source_kind === 'trade'
      ? `\n[Source: ${i.via?.startsWith('Google News') ? i.via.replace(/^Google News — /, '') : `${i.firm.name}, a trade publication covering ${i.firm.firm_type || 'one industry'}`}. Trade and local press cover lower-middle-market deals the PE press misses. Name the buyer and the target from the text; ${i.firm.name.startsWith('Google News') ? 'the search engine' : 'the publication'} is not a party to the deal. If no private equity firm, independent sponsor or PE-backed company is a party, this is not a PE deal.]`
      : advisorNote(i.firm, i.via)].join(''),
  published_at: i.date ? new Date(i.date.length === 10 ? i.date + 'T12:00:00Z' : i.date).toISOString() : null,
  source_name: i.firm.name, category_hint: HINT[i.kind] || null,
});

async function main() {
  const clock = deadline(Number(opt('budget-min', 100)));
  const phases = new Set(String(opt('phases', 'sites,sweep,gnews,platforms')).split(',').map((p) => p.trim()).filter(Boolean));
  if (flag('no-gnews')) ['sweep', 'gnews', 'platforms'].forEach((p) => phases.delete(p));
  if (flag('no-platforms')) phases.delete('platforms');
  const shard = parseShard(opt('shard', ''));
  const dry = flag('dry');

  let { firms } = await api('firms');
  firms = firms.filter((f) => (f.watch_tier ?? 4) <= Number(opt('tier', 4)));
  const readable = firms.filter((f) => (f.news_url || f.feed_url || f.deals_url) && !/\/lmm-sweep$/.test(f.website_url || ''));
  console.log(`${firms.filter((f) => f.source_kind === 'platform').length} platform companies; ` + `${firms.filter((f) => f.watchlist).length} watchlist sponsors, ${firms.filter((f) => f.source_kind === 'advisor' || f.source_kind === 'lender').length} advisors/lenders, ${firms.filter((f) => f.source_kind === 'trade').length} trade sources; ${readable.length} with something to read`);

  const total = { queued: 0, created: 0, seen: 0, items: [] };
  const titles = new Set(); // headlines already queued this run, so press coverage of the same news is not queued twice
  const key = (i) => i.title.toLowerCase().slice(0, 50);

  // Save one batch now: full text for what goes to the classifier, then the rows. This is the
  // checkpoint. Whatever was saved stays saved if the run is cancelled a minute later.
  const save = async (queue, seenOnly = [], label = '') => {
    if (!queue.length && !seenOnly.length) return;
    await pool(queue.filter((i) => i.via !== undefined && !i.via.startsWith('Google News') && !i.url.includes('#t-')), 6, async (it) => {
      if (clock.over(60_000) || !(await allowed(it.url))) return;
      const res = await get(it.url);
      if (res.ok) it.content = articleText(res.body);
    });
    total.items.push(...queue); total.seen += seenOnly.length;
    for (const r of queue) console.log(`  [${r.kind}] ${r.firm.name}: ${r.title}`);
    if (dry) { total.queued += queue.length; return; }
    let created = 0, queued = 0;
    for (const part of chunk([...queue.map((i) => toRow(i, false)), ...seenOnly.map((i) => toRow(i, true))], 200)) {
      const r = await api('items', { items: part });
      created += r.created; queued += r.queued;
    }
    total.created += created; total.queued += queued;
    console.log(`${label}saved ${created} rows, ${queued} queued for the classifier`);
  };
  // Of these search hits, the ones the database has not seen and this run has not already queued.
  const unseen = async (found) => {
    const fresh = new Set();
    for (const part of chunk([...new Set(found.map((i) => i.url))], 200)) (await api('check', { urls: part })).unknown.forEach((u) => fresh.add(u));
    const out = [];
    for (const it of found) if (fresh.has(it.url) && !titles.has(key(it))) { titles.add(key(it)); out.push(it); }
    return out;
  };

  // ---- firm sites, a batch at a time ----
  const failing = [];
  let sitesRead = 0, sitesLeft = 0;
  if (phases.has('sites')) {
    const mine = readable.filter((f) => inShard(f, shard));
    const todo = crawlOrder(notFresh(mine, Number(opt('fresh-hours', 0)))).slice(0, Number(opt('limit', 1e9)));
    console.log(`Shard ${shard.index + 1} of ${shard.count}: ${mine.length} firms, ${mine.length - todo.length} read in the last ${opt('fresh-hours', 0)}h and skipped, ${todo.length} to read`);
    const batches = chunk(todo, Number(opt('batch', 120)));
    for (const [n, batch] of batches.entries()) {
      if (clock.over(4 * 60_000)) { sitesLeft = todo.length - sitesRead; console.log(`Out of time: ${sitesLeft} firms left for the next run (they are first in line then)`); break; }
      const read = (await pool(batch, 8, readFirm)).filter((r) => r?.firm);
      failing.push(...read.filter((r) => r.failed).map((r) => r.firm.name));
      const unknown = new Set();
      for (const part of chunk([...new Set(read.flatMap((r) => r.found.map((i) => i.url)))], 200)) (await api('check', { urls: part })).unknown.forEach((u) => unknown.add(u));
      const queue = [], seenOnly = [];
      for (const r of read) {
        const fresh = [...new Map(r.found.filter((i) => unknown.has(i.url)).map((i) => [i.url, i])).values()];
        // Trade publications: deals only (their people moves are not PE news).
        const t = triage(fresh, { firstCrawl: !r.firm.last_scraped_at });
        if (r.firm.source_kind === 'trade' || r.firm.source_kind === 'platform') { t.seenOnly.push(...t.queue.filter((i) => i.kind === 'people' || i.kind === 'fund')); t.queue = t.queue.filter((i) => i.kind !== 'people' && i.kind !== 'fund'); }
        queue.push(...t.queue.map((i) => ({ ...i, firm: r.firm })));
        seenOnly.push(...t.seenOnly.map((i) => ({ ...i, firm: r.firm })));
      }
      queue.forEach((i) => titles.add(key(i)));
      await save(queue, seenOnly, `Batch ${n + 1} of ${batches.length} (${batch.length} firms): `);
      // Stamp every firm whose site answered, with or without anything new, so a later run today
      // skips it. A firm that could not be read is not stamped and is tried again.
      if (!dry) await api('crawled', { firm_ids: read.filter((r) => !r.failed).map((r) => r.firm.id) });
      sitesRead += batch.length;
    }
    await closeRenderer();
  }

  // ---- searches. Only shard 0 runs them, so a matrix of site shards does not repeat them. ----
  const searching = shard.index === 0;
  const sweepFirm = firms.find((f) => f.source_kind === 'trade' && /\/lmm-sweep$/.test(f.website_url || ''));
  // The sweep source's own stamp records when the searches last ran. With three scheduled slices
  // a day, a slice that starts soon after another reads firm sites but does not repeat the searches.
  const searchHours = Number(opt('search-fresh-hours', 0));
  if (searching && searchHours && sweepFirm && notFresh([sweepFirm], searchHours).length === 0 && [...phases].some((p) => p !== 'sites')) {
    console.log(`Searches ran in the last ${searchHours}h; not repeating them`);
    ['sweep', 'gnews', 'platforms'].forEach((p) => phases.delete(p));
  }
  // Serial acquirers first: platforms that already bought something in our tracker, every night,
  // while Google is still answering. The Dec 14 run was rate limited 166 searches in.
  if (searching && phases.has('platforms') && !clock.over(3 * 60_000)) {
    try {
      const proven = trackerPlatforms((await api('platforms')).platforms, firms);
      const fresh = await unseen(await platformSweep(firms, { clock, due: proven }));
      console.log(`Tracker platforms: ${proven.length} searched, ${fresh.length} new items`);
      await save(fresh, [], 'Tracker platforms: ');
    } catch (e) { console.warn('Tracker platforms not searched:', String(e)); }
  }
  if (searching && phases.has('sweep') && sweepFirm && !clock.over(3 * 60_000)) {
    const found = await sweep(sweepFirm, 2, { clock });
    const fresh = await unseen(found);
    console.log(`LMM phrase sweep: ${found.length} hits, ${fresh.length} new`);
    await save(fresh, [], 'LMM phrase sweep: ');
    if (!dry) await api('crawled', { firm_ids: [sweepFirm.id] });
  }

  if (searching && phases.has('gnews') && !clock.over(3 * 60_000)) {
    const active = crawlOrder(firms.filter((f) => f.watchlist && (f.watch_tier ?? 4) <= Number(opt('gnews-tier', 2))));
    const unread = firms.filter((f) => f.watchlist && (f.watch_tier ?? 4) > Number(opt('gnews-tier', 2)) && !f.news_url && !f.feed_url);
    console.log(`Searching Google News for the ${active.length} most active firms`);
    // Skip coverage of a headline the firm's own site already gave us this run.
    await googleNews(active, { clock, onPart: async (part) => save(await unseen(part), [], 'Google News firm search: ') });
    if (!clock.over(3 * 60_000)) await save(await unseen(await googleNewsBatched(unread, { clock })), [], 'Google News name search: ');
  }

  // Portfolio companies: add-ons the platform announced and the sponsor did not.
  if (searching && phases.has('platforms') && !clock.over(3 * 60_000)) {
    const fresh = await unseen(await platformSweep(firms, { clock }));
    console.log(`Platform sweep: ${fresh.length} new items`);
    await save(fresh, [], 'Platform sweep: ');
  }

  await closeRenderer();

  const counts = total.items.reduce((c, r) => ((c[r.kind] = (c[r.kind] || 0) + 1), c), {});
  console.log(`\n${total.items.length} new items for the classifier:`, counts, `| ${total.seen} recorded as already seen`);
  if (failing.length) console.log(`\n${failing.length} firm sites could not be read this run (first few: ${failing.slice(0, 8).join(', ')})`);
  if (!dry) console.log(`Saved ${total.created} rows, ${total.queued} queued for the classifier`);

  if (process.env.GITHUB_STEP_SUMMARY && !dry) {
    const lines = [`## Firm watch crawl (${[...phases].join(', ')}${shard.count > 1 ? `; shard ${shard.index + 1} of ${shard.count}` : ''})`,
      `${sitesRead} firm sites read, ${failing.length} unreadable${sitesLeft ? `, ${sitesLeft} left for the next run` : ''}. **${total.queued} new items** queued for tonight's issue.`, '', '| Type | Firm | Headline | Source |', '|---|---|---|---|',
      ...total.items.map((r) => `| ${r.kind} | ${r.firm.name} | [${r.title.replace(/\|/g, '/')}](${r.url}) | ${r.via} |`)];
    await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
