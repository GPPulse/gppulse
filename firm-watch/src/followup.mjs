// Follow-up searches. Two of our watchers see that a deal happened without seeing the deal:
//   - portfolio watch: a company's name appears on a sponsor's portfolio page;
//   - tombstone sweep: an advisor posts a picture of a tombstone with no link to an announcement.
// Until now both stopped there: the first went to the Editor's Desk as an unconfirmed signal and
// the second was recorded and dropped. But a deal with no sponsor release is often written up
// somewhere, by the company, its local paper or a trade site. This takes each such lead, searches
// Google News for the company, and queues what it finds for the classifier, which then has a
// dated article to read instead of a name on a page.
//
// A lead is { company, firm, role }: role 'sponsor' when firm is the buyer's private equity firm,
// 'advisor' when firm advised on the deal. Nothing is queued unless the headline names the company
// and reads like a transaction, or names the firm as well.
import { get, sleep, parseFeed, looksLikeFeed } from './lib.mjs';
import { giveUp } from './plan.mjs';

const GNEWS = { accept: 'application/rss+xml,application/xml,text/xml,*/*', gap: 0, retries: 0, timeout: 8000 };
const GENERIC = /^(the |a )?(group|holdings|partners|capital|solutions|services|systems|technologies|industries|company|enterprises|international|global|national|united|premier|summit|apex|pinnacle|alliance|legacy|heritage|frontier|horizon|momentum|access|compass|keystone|liberty|pioneer|atlas|phoenix|guardian|sterling|advantage|precision|quality|superior|standard|general)$/i;
const DEAL = /\b(acquir\w+|acquisition|invest(s|ed|ment)|recapitali[sz]\w+|partners? with|partnership|majority stake|sold to|sale (of|to)|buys|bought|purchas\w+|merg\w+|backed by|private equity|joins)\b/i;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').replace(/[,.]? (inc|llc|l\.l\.c|corp|corporation|co|ltd|lp)\.?$/i, '').trim();
/** "Foundation Investment Partners" -> "Foundation Investment": enough of the name to find in a headline. */
export const firmStem = (name) => cleanName(name).replace(/(\s+(capital|partners|equity|group|management|investments?|advisors|private|growth|llc|&|and|company|co))+$/i, '').trim();

/** Leads worth a search: a name distinctive enough that a headline match means something. One per company. */
export function searchable(leads) {
  const seen = new Set();
  return leads.map((l) => ({ ...l, company: cleanName(l.company) })).filter((l) => {
    const n = l.company, key = n.toLowerCase();
    if (n.length < 6 || n.length > 60 || GENERIC.test(n) || !/[a-z]/i.test(n) || /["()]/.test(n)) return false;
    if (n.split(' ').length === 1 && n.length < 8) return false;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** One search per lead: the company's name, with the firm or a deal word, in the last `days` days. */
export function followUpQuery(lead, days = 45) {
  const stem = firmStem(lead.firm.name);
  return `"${lead.company}" (${stem.length >= 4 ? `"${stem}" OR ` : ''}acquires OR acquired OR acquisition OR investment OR recapitalization OR "private equity") when:${days}d`;
}

/** Is this headline about the lead? The company by its whole name, and either a deal word or the firm. */
export function followUpHit(title, lead) {
  const t = String(title || '');
  if (!new RegExp(`(^|[^A-Za-z0-9])${esc(lead.company).replace(/\s+/g, '\\s+')}([^A-Za-z0-9]|$)`, 'i').test(t)) return false;
  const stem = firmStem(lead.firm.name);
  return DEAL.test(t) || (stem.length >= 4 && t.toLowerCase().includes(stem.toLowerCase()));
}

/** What the classifier is told about an item found this way. */
export function followUpNote(lead, source) {
  const from = source ? ` Found in ${source}.` : '';
  return lead.role === 'advisor'
    ? `\n[Source: press coverage.${from} ${lead.firm.name} lists a closed transaction involving ${lead.company} among its recent deals; ${lead.firm.name} was an adviser on that deal, not the buyer. Name the buyer, its private equity owner if any, and the target from the text. If no private equity firm, independent sponsor or PE-backed company is a party, this is not a PE deal.]`
    : `\n[Watchlist firm: ${lead.firm.name}.${from} ${lead.firm.name} now lists ${lead.company} among its portfolio companies. If the text describes ${lead.firm.name} or one of its portfolio companies buying or investing in ${lead.company}, that is the deal. If the text is about something else, or does not name a private equity party, go by the text.]`;
}

/**
 * Runs the searches. Returns items shaped like the crawler's: { url, title, date, source, lead }.
 * Stops when Google says slow down or the clock runs out; whatever was found by then is returned.
 */
export async function followUp(leads, { max = 40, days = 45, maxAgeDays = 45, clock, fetcher = get, pause = 900, now = Date.now() } = {}) {
  const todo = searchable(leads).slice(0, max);
  const out = [];
  const watch = giveUp();
  for (const lead of todo) {
    if (clock?.over(60_000)) break;
    const res = await fetcher(`https://news.google.com/rss/search?q=${encodeURIComponent(followUpQuery(lead, days))}&hl=en-US&gl=US&ceid=US:en`, GNEWS);
    if (pause) await sleep(pause);
    const usable = looksLikeFeed(res);
    if (watch.stop(res, usable)) break;
    if (!usable) continue;
    for (const it of parseFeed(res.body).slice(0, 15)) {
      const title = it.title.replace(/\s+-\s+[^-]+$/, '');
      const age = it.date ? Math.round((now - new Date(it.date.length === 10 ? it.date + 'T12:00:00Z' : it.date)) / 864e5) : null;
      if (age === null || age > maxAgeDays || !followUpHit(title, lead)) continue;
      out.push({ ...it, title, lead });
    }
  }
  const seen = new Set();
  const hits = out.filter((i) => { const k = `${i.lead.company}|${i.title.toLowerCase().slice(0, 50)}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return { hits, searched: todo.length, statuses: watch.statuses };
}

/** A row for the firm-watch edge function's `items` action. */
export const followUpRow = (i) => ({
  firm_id: i.lead.firm.id ?? null, url: i.url, title: i.title, seen_only: false,
  content: [i.summary || i.title, followUpNote(i.lead, i.source)].join(''),
  published_at: i.date ? new Date(i.date.length === 10 ? i.date + 'T12:00:00Z' : i.date).toISOString() : null,
  source_name: i.lead.role === 'advisor' ? `Google News — ${i.source || 'press'}` : i.lead.firm.name, category_hint: 'deal_flow',
});

/** Search, drop what the database already has, queue the rest. `api` is the edge-function client. */
export async function followUpAndQueue(leads, api, opts = {}) {
  const { hits, searched, statuses } = await followUp(leads, opts);
  const urls = [...new Set(hits.map((h) => h.url))];
  const unknown = new Set();
  for (let i = 0; i < urls.length; i += 200) (await api('check', { urls: urls.slice(i, i + 200) })).unknown.forEach((u) => unknown.add(u));
  const fresh = hits.filter((h) => unknown.has(h.url));
  let queued = 0;
  if (fresh.length && !opts.dry) queued = (await api('items', { items: fresh.map(followUpRow) })).queued ?? 0;
  return { searched, found: hits.length, fresh, queued, statuses };
}
