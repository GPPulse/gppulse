// Follow-up searches for leads that name a company but not a deal (src/followup.mjs), and the
// nightly search of platforms that have already bought something (trackerPlatforms in crawl.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { searchable, followUpQuery, followUpHit, followUpNote, followUp, followUpRow, followUpAndQueue, firmStem } from '../src/followup.mjs';
import { trackerPlatforms, platformNote, toRow, SWEEP_QUERIES } from '../src/crawl.mjs';
import { pictureLeads } from '../src/tombstones.mjs';

const FIP = { id: 'f1', name: 'Foundation Investment Partners', watchlist: true };
const bank = { id: 'a1', name: 'Capstone Partners', watchlist: false, source_kind: 'advisor' };
const feed = (items) => ({ ok: true, status: 200, body: `<?xml version="1.0"?><rss version="2.0"><channel>${items.map((i) => `<item><title>${i.title} - ${i.source}</title><link>${i.url}</link><pubDate>${new Date(i.date).toUTCString()}</pubDate><source url="https://x.test">${i.source}</source></item>`).join('')}</channel></rss>` });
const now = Date.parse('2026-12-14T20:00:00Z');

test('only names distinctive enough to search are searched, once each', () => {
  const leads = [
    { company: 'Marsh Power Tools, Inc.', firm: FIP, role: 'sponsor' },
    { company: 'Marsh Power Tools', firm: FIP, role: 'sponsor' },
    { company: 'Summit', firm: FIP, role: 'sponsor' },
    { company: 'Apex', firm: FIP, role: 'sponsor' },
    { company: 'Solutions', firm: FIP, role: 'sponsor' },
    { company: 'Neubus', firm: bank, role: 'advisor' },
    { company: 'Kanawha Scales', firm: bank, role: 'advisor' },
  ];
  assert.deepEqual(searchable(leads).map((l) => l.company), ['Marsh Power Tools', 'Kanawha Scales']);
});

test('the query names the company and the firm or a deal word; the firm is shortened to what a headline says', () => {
  assert.equal(firmStem('Foundation Investment Partners'), 'Foundation');
  assert.equal(firmStem('J.F. Lehman & Company'), 'J.F. Lehman');
  assert.equal(followUpQuery({ company: 'Marsh Power Tools', firm: FIP }), '"Marsh Power Tools" ("Foundation" OR acquires OR acquired OR acquisition OR investment OR recapitalization OR "private equity") when:45d');
});

test('a headline counts when it names the company and reads like a deal, or names the firm', () => {
  const lead = { company: 'Marsh Power Tools', firm: FIP, role: 'sponsor' };
  assert.ok(followUpHit('Spartan Tool Supply acquires Marsh Power Tools of Livonia', lead));
  assert.ok(followUpHit('Foundation adds Marsh Power Tools', lead));
  assert.ok(!followUpHit('Marsh Power Tools opens holiday sale', lead), 'no deal word, no firm');
  assert.ok(!followUpHit('Marshall Power Tools Ltd acquired by rival', lead), 'a different company');
  assert.ok(!followUpHit('Spartan Tool Supply acquires a Livonia distributor', lead), 'company not named');
});

test('the classifier is told what we know and that the text decides', () => {
  const s = followUpNote({ company: 'Marsh Power Tools', firm: FIP, role: 'sponsor' }, 'Crain\'s Detroit');
  assert.match(s, /Foundation Investment Partners now lists Marsh Power Tools among its portfolio companies/);
  assert.match(s, /go by the text/);
  const a = followUpNote({ company: 'Neubus Holdings', firm: bank, role: 'advisor' });
  assert.match(a, /Capstone Partners was an adviser on that deal, not the buyer/);
  assert.match(a, /this is not a PE deal/);
});

test('search: keeps dated, matching headlines; stops when Google says slow down', async () => {
  const leads = [
    { company: 'Marsh Power Tools', firm: FIP, role: 'sponsor' },
    { company: 'Tebco of Kentucky', firm: FIP, role: 'sponsor' },
    { company: 'American Key Supply', firm: FIP, role: 'sponsor' },
  ];
  const asked = [];
  const fetcher = async (url) => {
    asked.push(decodeURIComponent(url));
    if (asked.length === 1) return feed([
      { title: 'Spartan Tool Supply acquires Marsh Power Tools', source: 'Modern Distribution Management', url: 'https://mdm.test/a', date: '2026-12-11T15:00:00Z' },
      { title: 'Spartan Tool Supply acquires Marsh Power Tools', source: 'Another Site', url: 'https://other.test/a', date: '2026-12-12T15:00:00Z' },
      { title: 'Marsh Power Tools acquired in 2019 by an earlier owner', source: 'Old News', url: 'https://old.test/a', date: '2026-03-01T15:00:00Z' },
      { title: 'Marsh Power Tools hosts open house', source: 'Livonia Observer', url: 'https://obs.test/a', date: '2026-12-10T15:00:00Z' },
    ]);
    return { ok: false, status: 429, body: '' };
  };
  const r = await followUp(leads, { fetcher, pause: 0, now });
  assert.equal(asked.length, 2, 'stopped at the 429, did not ask a third time');
  assert.deepEqual(r.hits.map((h) => h.url), ['https://mdm.test/a'], 'one copy of the story; the old and the off-topic ones dropped');
  assert.equal(r.hits[0].title, 'Spartan Tool Supply acquires Marsh Power Tools');
  const row = followUpRow(r.hits[0]);
  assert.equal(row.firm_id, 'f1');
  assert.equal(row.category_hint, 'deal_flow');
  assert.match(row.content, /Watchlist firm: Foundation Investment Partners/);
  assert.equal(row.published_at, '2026-12-11T12:00:00.000Z'); // the feed reader keeps the day, not the hour
});

test('queueing: only addresses the database has not seen are sent, and a dry run sends none', async () => {
  const leads = [{ company: 'Marsh Power Tools', firm: FIP, role: 'sponsor' }];
  const fetcher = async () => feed([
    { title: 'Spartan Tool Supply acquires Marsh Power Tools', source: 'MDM', url: 'https://mdm.test/a', date: '2026-12-11T15:00:00Z' },
    { title: 'Marsh Power Tools sold to Spartan in private equity deal', source: 'Crain\'s', url: 'https://crains.test/b', date: '2026-12-11T18:00:00Z' },
  ]);
  const calls = [];
  const api = async (action, payload) => { calls.push([action, payload]); return action === 'check' ? { unknown: ['https://crains.test/b'] } : { queued: payload.items.length }; };
  const r = await followUpAndQueue(leads, api, { fetcher, pause: 0, now });
  assert.equal(r.queued, 1);
  assert.deepEqual(calls[1][1].items.map((i) => i.url), ['https://crains.test/b']);
  const dry = [];
  const r2 = await followUpAndQueue(leads, async (a, p) => { dry.push(a); return { unknown: ['https://crains.test/b'] }; }, { fetcher, pause: 0, now, dry: true });
  assert.deepEqual(dry, ['check']);
  assert.equal(r2.queued, 0);
});

test('pictured tombstones with no link become leads, for this month and last only', () => {
  const seenOnly = [
    { image: true, ref: null, month: '2026-12', title: 'Neubus Holdings: transaction closed', firm: bank },
    { image: true, ref: null, month: '2026-11', title: 'Acme Fabrication: transaction closed', firm: bank },
    { image: true, ref: null, month: '2026-08', title: 'Old Deal Co: transaction closed', firm: bank },
    { image: true, ref: null, month: null, title: 'Undated Co: transaction closed', firm: bank },
    { image: true, ref: 'https://x.test/release', month: '2026-12', title: 'Linked Co: release', firm: bank },
    { image: false, title: 'Worded tombstone', firm: bank },
  ];
  assert.deepEqual(pictureLeads(seenOnly, now).map((l) => [l.company, l.role]), [['Neubus Holdings', 'advisor'], ['Acme Fabrication', 'advisor']]);
});

test('tracker platforms: the busiest first, with the sponsor attached, common and stale names left out', () => {
  const firms = [{ id: 's1', name: 'J.F. Lehman & Company', watchlist: true }, { id: 's2', name: 'HGGC', watchlist: false }];
  const list = [
    { platform: 'Apella Wealth', sponsor: 'HGGC', deals: 1, last: '2026-12-08' },
    { platform: 'Crystal Clean', sponsor: 'J.F. Lehman & Company', deals: 2, last: '2026-11-19' },
    { platform: 'Inszone Insurance Services', sponsor: 'Lightyear Capital; BHMS Investments', deals: 2, last: '2026-12-09' },
    { platform: 'Momentum', sponsor: 'The Riverside Company', deals: 1, last: '2026-12-08' },
    { platform: 'ARG', sponsor: 'Bear Creek Partners', deals: 1, last: '2026-12-08' },
    { platform: 'Long Ago Platform', sponsor: 'Someone Capital', deals: 3, last: '2024-01-01' },
    { platform: 'Aprio', sponsor: 'Charlesbank Capital Partners', deals: 1, last: '2026-12-09' },
  ];
  const out = trackerPlatforms(list, firms, { now });
  assert.deepEqual(out.map((p) => p.name), ['Inszone Insurance Services', 'Crystal Clean', 'Aprio', 'Apella Wealth']);
  assert.equal(out[1].firm.id, 's1', 'a watchlist sponsor is its own row');
  assert.deepEqual([out[0].firm.id, out[0].firm.name, out[0].firm.watchlist], [null, 'Lightyear Capital; BHMS Investments', true], 'otherwise a stand-in carrying the name');
  // The row a hit becomes tells the classifier who owns the buyer.
  const row = toRow({ url: 'https://x.test/1', title: 'Inszone Insurance Services acquires agency', firm: out[0].firm, platform: out[0].name, via: 'Google News — Coverager', kind: 'add_on', date: '2026-12-08' }, false);
  assert.equal(row.firm_id, null);
  assert.match(row.content, /Inszone Insurance Services is a portfolio company of Lightyear Capital; BHMS Investments/);
});

test('a platform company\'s own news page: the note names its owner when we hold one', () => {
  assert.match(platformNote({ name: 'Wealthspire', focus: 'Madison Dearborn Partners' }), /Wealthspire is a portfolio company of Madison Dearborn Partners; if Wealthspire is the buyer, this is an add-on/);
  assert.match(platformNote({ name: 'Wealthspire', focus: null }), /name its owner only if the text does/);
  const row = toRow({ url: 'https://x.test/2', title: 'Wealthspire to acquire St. Clair Advisors', firm: { id: 'p1', name: 'Wealthspire', source_kind: 'platform', watchlist: false, focus: 'Madison Dearborn Partners' }, via: 'site', kind: 'add_on' }, false);
  assert.match(row.content, /Madison Dearborn Partners as the sponsor/);
});

test('the phrase sweep searches for deal counsel and lender notes', () => {
  assert.ok(SWEEP_QUERIES.includes('"represented" "private equity" "in its acquisition of"'));
  assert.ok(SWEEP_QUERIES.indexOf('"represented" "private equity" "in its acquisition of"') > SWEEP_QUERIES.indexOf('"has acquired" "a portfolio company of"'), 'among the broader phrases, 12 results each');
});
