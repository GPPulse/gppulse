// Tombstone sweep. Investment banks, lenders and deal counsel post a closed deal on their own
// transactions page, often weeks before anyone writes about it and often with no release at
// all. This job owns those pages:
//
//   1. Reads every transactions page already on file and queues the deals that are new.
//   2. Looks for a transactions page at advisors and lenders that have none on file, a
//      seventh of them each night, so every firm is rechecked once a week.
//
// Many of these pages draw their deals with script, which a plain read cannot see. Those are
// loaded through Apify's Web Fetch (APIFY_TOKEN), or in the local headless browser when no
// token is set. Rendering is only ever used on a page that already answered our own crawler
// and that robots.txt allows. A site that refuses us (401, 403, 429) or cannot be reached is
// skipped and never retried through Apify.
//
//   node src/tombstones.mjs [--limit 50] [--cycle 7] [--max-render 150] [--no-find] [--dry]
import { appendFile } from 'node:fs/promises';
import { get, pool, allowed, sameSite, findLinks, extractTombstones, extractTombstonesText, extractImageTombstones, extractImageTombstonesText, looksJsRendered, render, closeRenderer, apifyFetch, classify, RELEVANT } from './lib.mjs';
import { api, chunk } from './api.mjs';
import { followUpAndQueue } from './followup.mjs';
import { deadline } from './plan.mjs';
import { triage, articleText, advisorNote } from './crawl.mjs';
import { GUESS_DEALS, DEALS_TEXT, DEALS_PATH } from './discover.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);

const hash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };
const trim = (u) => u.replace(/\/$/, '');

/** Firms whose deals belong on a transactions page: banks, lenders, deal counsel, diligence firms. */
export const postsDeals = (f) => f.source_kind === 'advisor' || f.source_kind === 'lender';

/** A site that refused the crawler or could not be reached at discovery. Left alone. */
export const refusedUs = (f) => /^(http (401|403|407|429|451)|unreachable|blocked)/i.test(f.discovery_note || '');

/** Was this firm's transactions page only readable once rendered? Recorded in the note when it was found. */
export const needsRender = (f) => /transactions page \([^)]*rendered\)/i.test(f.discovery_note || '');

/** The firms with no transactions page on file that are due for a look today. */
export function dueToday(firms, dayIndex, cycle = 7) {
  return firms.filter((f) => postsDeals(f) && !f.deals_url && f.website_url && !refusedUs(f) && hash(f.name.toLowerCase()) % cycle === dayIndex % cycle);
}

/**
 * Deals on a page that has been read: the ones written out in words (from the markup or, failing
 * that, the text), plus the ones posted as pictures of tombstones.
 */
export function tombstonesFrom(res) {
  let worded = res.body ? extractTombstones(res.body, res.url) : [];
  if (worded.length < 3 && res.markdown) {
    const fromText = extractTombstonesText(res.markdown, res.url);
    if (fromText.length > worded.length) worded = fromText;
  }
  let pictured = res.body ? extractImageTombstones(res.body, res.url) : [];
  if (!pictured.length && res.markdown) pictured = extractImageTombstonesText(res.markdown, res.url);
  const out = new Map();
  for (const i of [...worded, ...pictured]) if (!out.has(i.url)) out.set(i.url, i);
  return [...out.values()].slice(0, 300);
}

/** A counter for rendered page loads, so one run cannot spend more than it was given. */
export const budget = (max) => { let used = 0; return { take: () => (used < max ? (used++, true) : false), get used() { return used; }, max }; };

/**
 * Find a firm's transactions page. `read` is a plain fetch and `show` a rendered one; both are
 * passed in so the search can be tested without a network. Returns { url, items, rendered } or null.
 */
export async function findDealsPage(firm, { read, show, canRead = async () => true, renders }) {
  const home = await read(firm.website_url);
  if (!home.ok) return null; // the site did not answer us: nothing more is tried
  const origin = new URL(home.url).origin;
  let links = findLinks(home.body, home.url, DEALS_TEXT, DEALS_PATH);
  // A home page built in the browser has no links to follow until it is rendered.
  if (!links.length && looksJsRendered(home.body) && renders.take()) {
    const shown = await show(home.url);
    if (shown.ok) links = findLinks(shown.body, shown.url, DEALS_TEXT, DEALS_PATH).filter((u) => sameSite(u, origin));
  }
  const linked = new Set(links.map(trim));
  const tried = new Set();
  for (const url of [...links, ...GUESS_DEALS.map((p) => origin + p)]) {
    if (tried.has(trim(url))) continue;
    tried.add(trim(url));
    if (!(await canRead(url))) continue;
    const res = await read(url);
    if (!res.ok || !sameSite(res.url, origin) || trim(res.url) === trim(origin)) continue;
    const plain = tombstonesFrom(res);
    if (plain.length >= 3) return { url: res.url, items: plain, rendered: false };
    // The page is there and answered, but shows no deals. Render it only if the site itself
    // links to it as its transactions page, or it is plainly an empty shell: a guessed address
    // that returns some other page is not worth a rendered load.
    if (!(linked.has(trim(url)) || looksJsRendered(res.body)) || !renders.take()) continue;
    const shown = await show(res.url);
    if (!shown.ok || !sameSite(shown.url, origin)) continue;
    const items = tombstonesFrom(shown);
    if (items.length >= 3) return { url: res.url, items, rendered: true };
  }
  return null;
}

/**
 * Split a page's deals into "queue for tonight" and "record as seen". A page read for the first
 * time is its whole back catalogue: only deals dated in the last ten days are news. On later
 * reads the crawler's usual rule applies (one or two new undated deals are news, a flood is a
 * redesign). `unknown` is the set of addresses the database has never seen.
 */
export function sortNew(items, unknown, { firstRead, now = Date.now() }) {
  const fresh = [...new Map(items.filter((i) => unknown.has(i.url)).map((i) => [i.url, i])).values()]
    .map((i) => { const k = classify(i.title); return { ...i, kind: RELEVANT.has(k) ? k : 'platform', via: 'tombstone' }; });
  // Every deal on the page being unknown also means a first read, whatever the firm's record says.
  const first = firstRead || (items.length >= 3 && fresh.length === items.length);
  // A picture of a tombstone says a deal closed but not who bought what. It is only worth the
  // classifier's time when the card links to the announcement and the picture went up this
  // month or last. The rest are recorded, so they are not looked at again.
  const cutoff = new Date(now); cutoff.setUTCMonth(cutoff.getUTCMonth() - 1);
  const lastMonth = cutoff.toISOString().slice(0, 7);
  const usable = (i) => !i.image || (Boolean(i.ref) && (!i.month || i.month >= lastMonth) && !(first && !i.month));
  const t = triage(fresh.filter(usable), { firstCrawl: first, now });
  // On a first read a pictured deal has no day to go by, only a month: take this month's.
  if (first) {
    const thisMonth = new Date(now).toISOString().slice(0, 7);
    const keep = t.seenOnly.filter((i) => i.image && i.month === thisMonth);
    t.queue.push(...keep);
    t.seenOnly = t.seenOnly.filter((i) => !keep.includes(i));
  }
  t.seenOnly.push(...fresh.filter((i) => !usable(i)));
  return t;
}

/** Pictured deals that link to no announcement and were posted this month or last: one lead per company. */
export function pictureLeads(seenOnly, now = Date.now()) {
  const cutoff = new Date(now); cutoff.setUTCMonth(cutoff.getUTCMonth() - 1);
  const lastMonth = cutoff.toISOString().slice(0, 7);
  return seenOnly.filter((i) => i.image && !i.ref && i.month && i.month >= lastMonth)
    .map((i) => ({ company: i.title.replace(/:\s*transaction closed$/i, '').trim(), firm: i.firm, role: 'advisor' }));
}

async function main() {
  const token = Boolean(process.env.APIFY_TOKEN);
  const renders = budget(Number(opt('max-render', 150)));
  const show = (url) => (token ? apifyFetch(url) : render(url));
  let { firms } = await api('firms');
  firms = firms.filter(postsDeals).slice(0, Number(opt('limit', 1e9)));
  const known = firms.filter((f) => f.deals_url);
  const due = flag('no-find') ? [] : dueToday(firms, Math.floor(Date.now() / 864e5), Number(opt('cycle', 7)));
  console.log(`Tombstone sweep: ${firms.length} advisors and lenders, ${known.length} transactions pages on file, ${due.length} firms due for a page search. Rendering through ${token ? 'Apify' : 'the local browser (APIFY_TOKEN not set)'}, at most ${renders.max} pages.`);

  // 1. Pages on file.
  const pages = [];
  let unreadable = 0, shownKnown = 0;
  await pool(known, 8, async (firm) => {
    if (!(await allowed(firm.deals_url))) return;
    let res = needsRender(firm) && renders.take() ? await show(firm.deals_url) : await get(firm.deals_url);
    if (!res.ok) { unreadable++; return; }
    let items = tombstonesFrom(res);
    // A page that used to list deals and now lists none has usually moved them behind script.
    if (!items.length && !res.rendered && looksJsRendered(res.body) && renders.take()) {
      const shown = await show(firm.deals_url);
      if (shown.ok) { res = shown; items = tombstonesFrom(shown); }
    }
    if (res.rendered) shownKnown++;
    pages.push({ firm, items, firstRead: false });
  });

  // 2. Firms with no page on file.
  const foundPages = [];
  await pool(due, 8, async (firm) => {
    const page = await findDealsPage(firm, { read: get, show, canRead: allowed, renders });
    if (!page) return;
    foundPages.push({ firm, page });
    pages.push({ firm, items: page.items, firstRead: true });
  });
  await closeRenderer();

  // 3. Which of these deals has the database never seen?
  const allUrls = [...new Set(pages.flatMap((p) => p.items.map((i) => i.url)))];
  const unknown = new Set();
  if (!flag('dry')) for (const part of chunk(allUrls, 200)) (await api('check', { urls: part })).unknown.forEach((u) => unknown.add(u));
  else allUrls.forEach((u) => unknown.add(u));

  const queue = [], seenOnly = [];
  for (const p of pages) {
    const t = sortNew(p.items, unknown, { firstRead: p.firstRead });
    queue.push(...t.queue.map((i) => ({ ...i, firm: p.firm })));
    seenOnly.push(...t.seenOnly.map((i) => ({ ...i, firm: p.firm })));
  }

  // A deal with a page of its own: give the classifier the write-up, not just the headline.
  // A pictured deal is read from the announcement its card links to.
  await pool(queue.filter((i) => i.ref || !i.url.includes('#t-')), 6, async (it) => {
    const target = it.ref || it.url;
    if (!(await allowed(target))) return;
    const res = await get(target);
    if (res.ok) it.content = articleText(res.body);
  });

  console.log(`${pages.length} pages read (${shownKnown} of the pages on file needed rendering, ${unreadable} unreadable today). ${foundPages.length} new transactions pages found (${foundPages.filter((f) => f.page.rendered).length} only readable once rendered). ${renders.used} rendered loads used.`);
  const pictures = pages.flatMap((p) => p.items).filter((i) => i.image);
  console.log(`${queue.length} new deals for the classifier, ${seenOnly.length} recorded as already seen. ${pictures.length} deals on these pages are pictures of tombstones; ${pictures.filter((i) => !i.ref).length} of those link to no announcement and cannot be read without reading the picture itself.`);
  for (const f of foundPages) console.log(`  new page: ${f.firm.name} ${f.page.url} (${f.page.items.length} deals${f.page.rendered ? ', rendered' : ''})`);
  for (const r of queue.slice(0, 60)) console.log(`  [${r.kind}] ${r.firm.name}: ${r.title}`);
  if (flag('dry')) return;

  // Save the pages found. This call rewrites the firm's whole discovery record, so what is
  // already on file is sent back with it.
  for (const part of chunk(foundPages, 40)) {
    await api('discovered', { firms: part.map(({ firm, page }) => ({
      id: firm.id, news_url: firm.news_url ?? null, feed_url: firm.feed_url ?? null, linkedin_url: firm.linkedin_url ?? null,
      signup_page: firm.signup_page ?? null, signup_provider: firm.signup_provider ?? null, deals_url: page.url,
      note: `${(firm.discovery_note || 'ok').replace(/;? ?transactions page \([^)]*\)/i, '').replace(/^no news source found$/i, 'ok').slice(0, 220)}; transactions page (${page.items.length} tombstones${page.rendered ? ', rendered' : ''})`,
    })) });
  }

  const row = (i, seen_only) => ({
    firm_id: i.firm.id, url: i.url, title: i.title, seen_only,
    content: seen_only ? null : [i.content || i.title, i.ref ? `\nAnnouncement: ${i.ref}` : '', i.month ? `\nTombstone posted ${i.month}.` : '', advisorNote(i.firm, 'tombstone')].join(''),
    published_at: i.date ? new Date(i.date.length === 10 ? i.date + 'T12:00:00Z' : i.date).toISOString() : null,
    source_name: i.firm.name, category_hint: 'deal_flow',
  });
  let created = 0, queued = 0;
  for (const part of chunk([...queue.map((i) => row(i, false)), ...seenOnly.map((i) => row(i, true))], 200)) {
    const r = await api('items', { items: part });
    created += r.created; queued += r.queued;
  }
  console.log(`Saved ${created} rows, ${queued} queued for the classifier`);

  // Pictured tombstones with no link: the picture says a deal closed and names one company. Look
  // for the announcement in the press, for pictures posted this month or last.
  const leads = pictureLeads(seenOnly);
  if (leads.length && !flag('no-follow-up')) {
    try {
      const f = await followUpAndQueue(leads, api, { max: Number(opt('follow-up', 40)), clock: deadline(Number(opt('follow-up-min', 8))) });
      queued += f.queued;
      console.log(`Follow-up: ${f.searched} of ${leads.length} pictured deals searched, ${f.found} matching headlines, ${f.queued} queued for the classifier.`);
      for (const h of f.fresh.slice(0, 30)) console.log(`  ${h.lead.firm.name} / ${h.lead.company}: ${h.title}`);
    } catch (e) { console.warn('Follow-up search failed:', String(e)); }
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    const lines = ['## Tombstone sweep',
      `${pages.length} transactions pages read, ${unreadable} unreadable. **${queued} new deals** queued for tonight's issue. ${foundPages.length} new pages found, ${known.length + foundPages.length} now on file of ${firms.length} advisors and lenders. ${renders.used} rendered loads (${token ? 'Apify' : 'local browser'}).`,
      '', '| Firm | Deal | Date |', '|---|---|---|',
      ...queue.map((r) => `| ${r.firm.name} | [${r.title.replace(/\|/g, '/')}](${r.url}) | ${r.date || ''} |`),
      ...(foundPages.length ? ['', '### New transactions pages', ...foundPages.map((f) => `- ${f.firm.name}: ${f.page.url} (${f.page.items.length} deals${f.page.rendered ? ', rendered' : ''})`)] : [])];
    await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
