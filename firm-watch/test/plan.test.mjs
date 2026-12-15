// The crawl plan: shards, order, the checkpoint, and stopping on time. See src/plan.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { parseShard, shardOf, inShard, crawlOrder, notFresh, deadline, giveUp, searchOrder } from '../src/plan.mjs';

const run = promisify(execFile);
const cwd = new URL('..', import.meta.url).pathname;
const listen = (handler) => new Promise((resolve) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => resolve(s)); });

test('shards: every firm lands in exactly one, the same one every run, and they are even', () => {
  assert.deepEqual(parseShard('2/4'), { index: 2, count: 4 });
  assert.deepEqual(parseShard(''), { index: 0, count: 1 });
  assert.deepEqual(parseShard('7/4'), { index: 3, count: 4 });
  const firms = Array.from({ length: 3200 }, (_, i) => ({ id: `0b9c${i.toString(16).padStart(4, '0')}-6a1e-4f5c-9d2a-${(i * 7919).toString(16).padStart(12, '0')}` }));
  const sizes = [0, 0, 0, 0];
  for (const f of firms) {
    const hits = [0, 1, 2, 3].filter((i) => inShard(f, { index: i, count: 4 }));
    assert.equal(hits.length, 1);
    assert.equal(shardOf(f, 4), hits[0]);
    sizes[hits[0]]++;
  }
  for (const n of sizes) assert.ok(n > 700 && n < 900, `shard sizes ${sizes}`);
  assert.ok(firms.every((f) => inShard(f, parseShard(''))), 'one shard holds everything');
});

test('order: firms with recent deals first, then tier, then whoever has waited longest', () => {
  const firms = [
    { id: 'a', name: 'Tier three, never read', watchlist: true, watch_tier: 3, last_scraped_at: null },
    { id: 'b', name: 'Tier one, read yesterday', watchlist: true, watch_tier: 1, last_scraped_at: '2026-12-13T20:00:00Z' },
    { id: 'c', name: 'Tier one, read last week', watchlist: true, watch_tier: 1, last_scraped_at: '2026-12-07T20:00:00Z' },
    { id: 'd', name: 'Tier three, two deals this quarter', watchlist: true, watch_tier: 3, recent_deals: 2, last_scraped_at: '2026-12-13T20:00:00Z' },
    { id: 'e', name: 'Advisor', watchlist: false, source_kind: 'advisor', watch_tier: null, last_scraped_at: null },
    { id: 'f', name: 'Tier two', watchlist: true, watch_tier: 2, last_scraped_at: null },
    { id: 'g', name: 'Tier four, one deal', watchlist: true, watch_tier: 4, recent_deals: 1, last_scraped_at: null },
  ];
  assert.deepEqual(crawlOrder(firms).map((f) => f.id), ['d', 'g', 'c', 'b', 'f', 'e', 'a']);
});

test('search order: firms with recent deals always lead; the rest take turns so all are searched', () => {
  const firms = Array.from({ length: 632 }, (_, i) => ({ id: `f${String(i).padStart(3, '0')}`, name: `Firm ${i}`, watchlist: true, watch_tier: i % 2 ? 1 : 2, recent_deals: i < 12 ? 1 : 0 }));
  const H = 3600_000, t0 = Date.parse('2026-12-15T00:00:00Z');
  const searched = new Set();
  const runs = [0, 4, 8, 12, 16, 20].map((h) => searchOrder(firms, t0 + h * H).slice(0, 166).map((f) => f.id));
  for (const run of runs) {
    for (let i = 0; i < 12; i++) assert.ok(run.includes(`f${String(i).padStart(3, '0')}`), 'a firm with a recent deal is in every run');
    run.forEach((id) => searched.add(id));
  }
  assert.notDeepEqual(runs[0], runs[1], 'a different slice four hours later');
  assert.deepEqual(searchOrder(firms, t0).map((f) => f.id), searchOrder(firms, t0 + 2 * H).map((f) => f.id), 'the same slice inside one window');
  assert.equal(searched.size, 632, 'every firm searched within a day of four-hour runs');
  assert.equal(new Set(searchOrder(firms, t0).map((f) => f.id)).size, 632, 'nobody dropped or doubled');
  assert.deepEqual(searchOrder([], t0), []);
});

test('checkpoint: a firm read in the last few hours is skipped; one never read is not', () => {
  const now = Date.parse('2026-12-14T20:00:00Z');
  const firms = [{ id: 1, last_scraped_at: '2026-12-14T17:30:00Z' }, { id: 2, last_scraped_at: '2026-12-14T09:00:00Z' }, { id: 3, last_scraped_at: null }];
  assert.deepEqual(notFresh(firms, 5, now).map((f) => f.id), [2, 3]);
  assert.equal(notFresh(firms, 0, now).length, 3, 'no window given: read everything');
});

test('deadline and giving up on a search service', () => {
  let t = 0;
  const d = deadline(10, 0, () => t);
  assert.equal(d.over(), false);
  t = 7 * 60_000; assert.equal(d.over(4 * 60_000), true, 'inside the reserve'); assert.equal(d.over(60_000), false);
  t = 10 * 60_000; assert.equal(d.over(), true);

  const g = giveUp(3);
  assert.equal(g.stop({ status: 200 }, true), false);
  assert.equal(g.stop({ status: 0 }, false), false);
  assert.equal(g.stop({ status: 200 }, true), false, 'a good answer resets the count');
  assert.equal(g.stop({ status: 0 }, false), false);
  assert.equal(g.stop({ status: 503 }, false), false);
  assert.equal(g.stop({ status: 0 }, false), true, 'three in a row with nothing usable');
  assert.equal(giveUp().stop({ status: 429 }, false), true, 'told to slow down: stop at once');
  assert.deepEqual(g.statuses, { 200: 2, 0: 3, 503: 1 });
});

// The failure of Dec 3 to Dec 14: the crawl died partway and had saved nothing. Here the
// database goes away after the first batch; that batch must already be saved and stamped, and
// the next run must pick up with the firms that were not reached.
test('a crawl cut off partway keeps what it read, and the next run resumes', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const news = readFileSync(new URL('./fixtures/news.html', import.meta.url), 'utf8').replace('11/02/2026', `${today.slice(5, 7)}/${today.slice(8)}/${today.slice(0, 4)}`);
  const hits = {};
  const firmSite = (id) => listen((req, res) => {
    if (req.url === '/news/') hits[id] = (hits[id] || 0) + 1;
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(req.url === '/news/' ? news.replaceAll('https://www.huroncapital.com', `http://${req.headers.host}`) : `<html><body><article><p>${'The firm today announced the promotion of Jane Doe to Partner, effective immediately. '.repeat(4)}</p></article></body></html>`);
  });
  const sites = { f1: await firmSite('f1'), f2: await firmSite('f2'), f3: await firmSite('f3') };
  const lastWeek = new Date(Date.now() - 7 * 864e5).toISOString();
  const db = {
    firms: Object.entries(sites).map(([id, s], i) => ({ id, name: `Firm ${id}`, website_url: `http://127.0.0.1:${s.address().port}`, news_url: `http://127.0.0.1:${s.address().port}/news/`, feed_url: null, deals_url: null, watchlist: true, source_kind: 'sponsor', watch_tier: i + 1, last_scraped_at: lastWeek })),
    content: new Map(), itemCalls: 0, failAfter: 1,
  };
  const fn = await listen((req, res) => {
    let raw = ''; req.on('data', (c) => (raw += c)); req.on('end', () => {
      const b = JSON.parse(raw); let out = {};
      if (b.action === 'firms') out = { firms: db.firms };
      if (b.action === 'check') out = { unknown: b.urls.filter((u) => !db.content.has(u)) };
      if (b.action === 'items') {
        if (++db.itemCalls > db.failAfter) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end('{"error":"gone"}'); }
        for (const i of b.items) db.content.set(i.url, i); out = { created: b.items.length, queued: b.items.filter((i) => !i.seen_only).length };
      }
      if (b.action === 'crawled') { for (const id of b.firm_ids) db.firms.find((f) => f.id === id).last_scraped_at = new Date().toISOString(); out = { stamped: b.firm_ids.length }; }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out));
    });
  });
  const env = { ...process.env, FW_HOST_GAP_MS: '0', FIRM_WATCH_URL: `http://127.0.0.1:${fn.address().port}`, PIPELINE_SECRET: 's3cret', GITHUB_STEP_SUMMARY: '' };
  const crawl = (...a) => run('node', ['src/crawl.mjs', '--phases', 'sites', '--batch', '1', '--fresh-hours', '5', ...a], { env, cwd });
  const stamped = () => db.firms.filter((f) => f.last_scraped_at !== lastWeek).map((f) => f.id);
  try {
    await assert.rejects(crawl(), 'the run dies when the database goes away on the second batch');
    assert.deepEqual(stamped(), ['f1'], 'the first batch was stamped before the run died');
    assert.equal([...db.content.values()].filter((r) => r.firm_id === 'f1' && !r.seen_only).length, 1, "and its news is saved for tonight's classifier");
    assert.equal([...db.content.values()].filter((r) => r.firm_id !== 'f1').length, 0);

    // Next run, same day: the firm already read is skipped, the others are read and saved.
    db.failAfter = Infinity;
    const again = await crawl();
    assert.match(again.stdout, /3 firms, 1 read in the last 5h and skipped, 2 to read/);
    assert.equal(hits.f1, 1, 'the firm read before the cut-off was not fetched again');
    assert.deepEqual(stamped().sort(), ['f1', 'f2', 'f3']);
    assert.equal([...db.content.values()].filter((r) => !r.seen_only).length, 3);

    // Shards: two shards between them read every firm once, and neither runs the searches.
    for (const f of db.firms) f.last_scraped_at = lastWeek;
    const before = { ...hits };
    const out0 = await crawl('--shard', '0/2'), out1 = await crawl('--shard', '1/2');
    for (const id of Object.keys(sites)) assert.equal(hits[id] - before[id], 1, `${id} read by exactly one shard`);
    assert.doesNotMatch(out0.stdout + out1.stdout, /Google News|LMM phrase sweep/);

    // Out of time before it starts: nothing is read, and the run says how many firms are left.
    for (const f of db.firms) f.last_scraped_at = lastWeek;
    const late = await crawl('--budget-min', '1');
    assert.match(late.stdout, /Out of time: 3 firms left for the next run/);
    assert.deepEqual(stamped(), []);
  } finally { for (const s of Object.values(sites)) s.close(); fn.close(); }
});
