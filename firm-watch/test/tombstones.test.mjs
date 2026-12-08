import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractTombstones, extractTombstonesText, apifyFetch, APIFY_FETCH } from '../src/lib.mjs';
import { postsDeals, refusedUs, needsRender, dueToday, tombstonesFrom, budget, findDealsPage, sortNew } from '../src/tombstones.mjs';

const fx = (n) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
const page = (url, body, extra = {}) => ({ ok: true, status: 200, url, type: 'text/html', body, ...extra });
const miss = (url, status = 404) => ({ ok: false, status, url, type: '', body: '' });
const SHELL = '<html><head><script src="a.js"></script><script src="b.js"></script><script src="c.js"></script></head><body><div id="root"></div></body></html>';
const MD = `# Transactions

![Acme Fasteners logo](a.png) has been acquired by ![Huron Capital](b.png)

- [Beta Pumps, a portfolio company of Align Capital Partners, has acquired Delta Flow Controls](/t/beta)
- Gamma Foods has been recapitalized by Centre Partners, March 4, 2026

We have advised on the sale of more than 200 companies, each one acquired by a buyer we knew well.

Contact us`;

test('text extractor: one deal per line, logos and links reduced to their words, firm prose skipped', () => {
  const items = extractTombstonesText(MD, 'https://bank.example/transactions/');
  assert.deepEqual(items.map((i) => i.title), [
    'Acme Fasteners has been acquired by Huron Capital',
    'Beta Pumps, a portfolio company of Align Capital Partners, has acquired Delta Flow Controls',
    'Gamma Foods has been recapitalized by Centre Partners, March 4, 2026',
  ]);
  assert.equal(items[2].date, '2026-03-04');
  assert.ok(items.every((i) => i.url.startsWith('https://bank.example/transactions/#t-')));
  assert.deepEqual(extractTombstonesText(MD, 'https://bank.example/transactions/').map((i) => i.url), items.map((i) => i.url), 'addresses are stable between reads');
});

test('tombstonesFrom: markup first, text when the markup shows fewer than three deals', () => {
  const url = 'https://bank.example/transactions/';
  assert.equal(tombstonesFrom(page(url, fx('tombstones.html'))).length, extractTombstones(fx('tombstones.html'), url).length);
  assert.equal(tombstonesFrom(page(url, '<html><body><p>Loading</p></body></html>', { markdown: MD })).length, 3);
  assert.equal(tombstonesFrom(page(url, '<html><body></body></html>')).length, 0);
});

test('which firms are swept, skipped or rendered', () => {
  assert.ok(postsDeals({ source_kind: 'advisor' }) && postsDeals({ source_kind: 'lender' }));
  assert.ok(!postsDeals({ source_kind: 'sponsor' }) && !postsDeals({ source_kind: 'trade' }));
  assert.ok(refusedUs({ discovery_note: 'http 403' }) && refusedUs({ discovery_note: 'unreachable (ETIMEDOUT)' }) && refusedUs({ discovery_note: 'http 429' }));
  assert.ok(!refusedUs({ discovery_note: 'ok; news page (9 items)' }) && !refusedUs({ discovery_note: 'no news source found' }) && !refusedUs({}));
  assert.ok(needsRender({ discovery_note: 'ok; feed; transactions page (12 tombstones, rendered)' }));
  assert.ok(!needsRender({ discovery_note: 'ok; news page (9 items, rendered) + transactions page (12 tombstones)' }));
});

test('page search rotation: every eligible firm comes up exactly once a cycle', () => {
  const firms = Array.from({ length: 70 }, (_, i) => ({ name: `Bank ${i}`, source_kind: 'advisor', website_url: `https://b${i}.example` }));
  firms.push({ name: 'Has Page', source_kind: 'advisor', website_url: 'https://x.example', deals_url: 'https://x.example/t' });
  firms.push({ name: 'Refused', source_kind: 'advisor', website_url: 'https://y.example', discovery_note: 'http 403' });
  firms.push({ name: 'Sponsor', source_kind: 'sponsor', website_url: 'https://z.example' });
  const seen = [];
  for (let d = 100; d < 107; d++) seen.push(...dueToday(firms, d, 7).map((f) => f.name));
  assert.equal(seen.length, 70);
  assert.equal(new Set(seen).size, 70);
  assert.ok(!seen.includes('Has Page') && !seen.includes('Refused') && !seen.includes('Sponsor'));
});

test('budget stops at its limit', () => {
  const b = budget(2);
  assert.deepEqual([b.take(), b.take(), b.take()], [true, true, false]);
  assert.equal(b.used, 2);
});

test('findDealsPage: a page readable as it stands costs no rendered load', async () => {
  const site = {
    'https://bank.example': page('https://bank.example/', '<a href="/transactions/">Transactions</a><a href="/team">Team</a>'),
    'https://bank.example/transactions/': page('https://bank.example/transactions/', fx('tombstones.html')),
  };
  const renders = budget(5);
  const found = await findDealsPage({ website_url: 'https://bank.example' }, { read: async (u) => site[u] ?? miss(u), show: async () => { throw new Error('should not render'); }, renders });
  assert.equal(found.url, 'https://bank.example/transactions/');
  assert.equal(found.rendered, false);
  assert.ok(found.items.length >= 3);
  assert.equal(renders.used, 0);
});

test('findDealsPage: a linked page that shows nothing until rendered is rendered once and found', async () => {
  const site = {
    'https://bank.example': page('https://bank.example/', '<a href="/closed-deals">Transactions</a>'),
    'https://bank.example/closed-deals': page('https://bank.example/closed-deals', '<html><body><div class="grid"></div><p>Filter by year</p></body></html>'),
  };
  const shown = [];
  const renders = budget(5);
  const found = await findDealsPage({ website_url: 'https://bank.example' }, {
    read: async (u) => site[u] ?? miss(u),
    show: async (u) => { shown.push(u); return page(u, '<html><body></body></html>', { markdown: MD, rendered: true }); },
    renders,
  });
  assert.deepEqual(shown, ['https://bank.example/closed-deals']);
  assert.equal(found.rendered, true);
  assert.equal(found.items.length, 3);
  assert.equal(renders.used, 1);
});

test('findDealsPage: a browser-built home page is rendered to find its links', async () => {
  const site = { 'https://bank.example': page('https://bank.example/', SHELL), 'https://bank.example/track-record': page('https://bank.example/track-record', SHELL) };
  const shown = [];
  const found = await findDealsPage({ website_url: 'https://bank.example' }, {
    read: async (u) => site[u] ?? miss(u),
    show: async (u) => { shown.push(u); return u === 'https://bank.example/' ? page(u, '<a href="/track-record">Track Record</a>', { rendered: true }) : page(u, fx('tombstones.html'), { rendered: true }); },
    renders: budget(5),
  });
  assert.deepEqual(shown, ['https://bank.example/', 'https://bank.example/track-record']);
  assert.equal(found.url, 'https://bank.example/track-record');
  assert.equal(found.rendered, true);
});

test('findDealsPage: a site that refuses us is never rendered, and guessed pages are not rendered on a hunch', async () => {
  let rendered = 0;
  const show = async (u) => { rendered++; return page(u, fx('tombstones.html'), { rendered: true }); };
  assert.equal(await findDealsPage({ website_url: 'https://blocked.example' }, { read: async (u) => miss(u, 403), show, renders: budget(5) }), null);
  // Home answers, nothing links to a transactions page, and /transactions returns an ordinary page with no deals.
  const site = { 'https://plain.example': page('https://plain.example/', '<a href="/about">About</a><a href="/team">Team</a><a href="/a">A</a><a href="/b">B</a><a href="/c">C</a><a href="/d">D</a><a href="/e">E</a><a href="/f">F</a>'),
    'https://plain.example/transactions': page('https://plain.example/transactions', `<html><body>${'<a href="/x">x</a>'.repeat(10)}<p>${'Plain words about a firm. '.repeat(30)}</p></body></html>`) };
  assert.equal(await findDealsPage({ website_url: 'https://plain.example' }, { read: async (u) => site[u] ?? miss(u), show, renders: budget(5) }), null);
  assert.equal(rendered, 0);
});

test('findDealsPage: stops rendering when the budget is spent, and respects robots', async () => {
  const site = { 'https://bank.example': page('https://bank.example/', '<a href="/transactions">Transactions</a>'), 'https://bank.example/transactions': page('https://bank.example/transactions', '<html><body><p>Loading</p></body></html>') };
  let rendered = 0;
  const show = async (u) => { rendered++; return page(u, fx('tombstones.html'), { rendered: true }); };
  assert.equal(await findDealsPage({ website_url: 'https://bank.example' }, { read: async (u) => site[u] ?? miss(u), show, renders: budget(0) }), null);
  assert.equal(await findDealsPage({ website_url: 'https://bank.example' }, { read: async (u) => site[u] ?? miss(u), show, canRead: async (u) => !u.includes('/transactions'), renders: budget(5) }), null);
  assert.equal(rendered, 0);
});

test('sortNew: a first read is a back catalogue, only recently dated deals are news', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const items = [
    { url: 'u#t-1', title: 'Acme has been acquired by Huron Capital', date: '2026-12-03' },
    { url: 'u#t-2', title: 'Beta has been acquired by Align Capital', date: '2024-05-01' },
    { url: 'u#t-3', title: 'Gamma has been recapitalized by Centre Partners', date: null },
  ];
  const t = sortNew(items, new Set(items.map((i) => i.url)), { firstRead: true, now });
  assert.deepEqual(t.queue.map((i) => i.url), ['u#t-1']);
  assert.equal(t.seenOnly.length, 2);
  assert.equal(t.queue[0].via, 'tombstone');
  // The same page with every deal unknown is treated as a first read even if nobody said so.
  assert.deepEqual(sortNew(items, new Set(items.map((i) => i.url)), { firstRead: false, now }).queue.map((i) => i.url), ['u#t-1']);
});

test('sortNew: on a page read before, one new undated deal is news and a flood is not', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const old = Array.from({ length: 6 }, (_, i) => ({ url: `u#t-old${i}`, title: `Old ${i} has been acquired by Buyer ${i}`, date: null }));
  const one = { url: 'u#t-new', title: 'Newco has been acquired by Huron Capital', date: null };
  assert.deepEqual(sortNew([one, ...old], new Set([one.url]), { firstRead: false, now }).queue.map((i) => i.url), ['u#t-new']);
  const flood = Array.from({ length: 5 }, (_, i) => ({ url: `u#t-f${i}`, title: `Flood ${i} has been acquired by Buyer ${i}`, date: null }));
  const t = sortNew([...flood, ...old], new Set(flood.map((i) => i.url)), { firstRead: false, now });
  assert.equal(t.queue.length, 0);
  assert.equal(t.seenOnly.length, 5);
});

test('apifyFetch: sends the token as a bearer header, maps the reply, and fails closed', async () => {
  let sent;
  const ok = await apifyFetch('https://bank.example/t', { token: 'tok', fetchImpl: async (url, init) => { sent = { url, init }; return { ok: true, status: 200, json: async () => ({ url: 'https://bank.example/t', fetch: { loadedUrl: 'https://bank.example/t/', httpStatusCode: 200 }, html: '<p>x</p>', markdown: 'x' }) }; } });
  assert.equal(sent.url, APIFY_FETCH);
  assert.equal(sent.init.headers.authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(sent.init.body), { url: 'https://bank.example/t', formats: ['html', 'markdown'], wait: 4000 });
  assert.deepEqual([ok.ok, ok.url, ok.rendered, ok.markdown], [true, 'https://bank.example/t/', true, 'x']);
  assert.equal((await apifyFetch('https://x.example', { token: '' })).ok, false, 'no token, no request');
  assert.equal((await apifyFetch('https://x.example', { token: 't', fetchImpl: async () => ({ ok: false, status: 402 }) })).ok, false);
  assert.equal((await apifyFetch('https://x.example', { token: 't', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ fetch: { httpStatusCode: 403 }, html: 'denied' }) }) })).ok, false, 'the target page refusing is a failure');
  assert.equal((await apifyFetch('https://x.example', { token: 't', fetchImpl: async () => { throw new Error('boom'); } })).ok, false);
});

// ---------- tombstones posted as pictures ----------
import { extractImageTombstones, extractImageTombstonesText, imageDealName } from '../src/lib.mjs';

test('picture tombstones: company from the file name, month from the upload folder, link to the announcement', () => {
  const items = extractImageTombstones(fx('tombstones-images.html'), 'https://bank.example/transactions/');
  assert.deepEqual(items.map((i) => [i.title, i.month, i.ref]), [
    ['World Group: World Group Announces Sale Of Warehouse Division To Rbw Logistics', '2026-12', 'https://www.worldshipping.com/world-group-announces-sale-of-warehouse-division-to-rbw-logistics/'],
    ['Stridas: Redwood Acquires Stridas', '2026-11', 'https://www.prnewswire.com/news-releases/redwood-acquires-stridas-302576561.html'],
    ['Mexpress: transaction closed', '2025-12', null],
    ['Rig Runner: transaction closed', '2024-02', null],
  ], 'a numbered file with no name is skipped; site logos, team photos and footer badges are not deals');
  assert.ok(items.every((i) => i.image && i.date === null && i.url.startsWith('https://bank.example/transactions/#t-')));
  assert.deepEqual(extractImageTombstones(fx('tombstones-images.html'), 'https://bank.example/transactions/').map((i) => i.url), items.map((i) => i.url));
});

test('picture tombstones read the same from a rendered page\'s text', () => {
  const md = `# Transactions\n\n![](https://bank.example/app/uploads/2026/12/World-Group-Tombstone-for-Website.png)\n\n[Click Here for More Information.](https://www.worldshipping.com/world-group-announces-sale-of-warehouse-division-to-rbw-logistics/)\n\n![](https://bank.example/app/uploads/2025/12/Mexpress-Tombstone-for-Website.png)\n\n![](https://bank.example/app/uploads/2022/12/41.jpg)\n\n![Jane](https://bank.example/app/uploads/2021/05/jane-doe.jpg)`;
  const fromText = extractImageTombstonesText(md, 'https://bank.example/transactions/');
  const fromHtml = extractImageTombstones(fx('tombstones-images.html'), 'https://bank.example/transactions/');
  assert.deepEqual(fromText.map((i) => [i.title, i.ref]), [['World Group: World Group Announces Sale Of Warehouse Division To Rbw Logistics', 'https://www.worldshipping.com/world-group-announces-sale-of-warehouse-division-to-rbw-logistics/'], ['Mexpress: transaction closed', null]]);
  assert.equal(fromText[0].url, fromHtml[0].url, 'same address either way, so a deal is never counted twice');
});

test('imageDealName drops sizes, version tags and filler words', () => {
  assert.equal(imageDealName('https://x.example/uploads/PortX-Logistics-Tombstone-1.jpg'), 'PortX Logistics');
  assert.equal(imageDealName('/u/acme_fasteners_tombstone_final_v2-600x400.webp'), 'Acme Fasteners');
  assert.equal(imageDealName('/u/41.jpg'), null);
  assert.equal(imageDealName('/u/tombstone-for-website.png'), null);
});

test('tombstonesFrom counts worded and pictured deals together', () => {
  const url = 'https://bank.example/transactions/';
  assert.equal(tombstonesFrom(page(url, fx('tombstones-images.html'))).length, 4);
  assert.equal(tombstonesFrom(page(url, fx('tombstones.html'))).filter((i) => i.image).length, 0);
});

test('sortNew: pictured deals need an announcement link and a recent month', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const items = extractImageTombstones(fx('tombstones-images.html'), 'https://bank.example/transactions/');
  const all = new Set(items.map((i) => i.url));
  // First read: only this month's pictured deal with a link is news.
  const first = sortNew(items, all, { firstRead: true, now });
  assert.deepEqual(first.queue.map((i) => i.title.split(':')[0]), ['World Group']);
  assert.equal(first.seenOnly.length, 3);
  // Later read, one new picture from last month with a link: news. One with no link: recorded only.
  const later = sortNew([...items, { url: 'u#t-x', title: 'Old: transaction closed', date: null }], new Set([items[1].url, items[2].url]), { firstRead: false, now });
  assert.deepEqual(later.queue.map((i) => i.title.split(':')[0]), ['Stridas']);
  assert.deepEqual(later.seenOnly.map((i) => i.title.split(':')[0]), ['Mexpress']);
});
