// How a crawl is cut up so that it finishes, and so that a run that is cut off loses little.
//
// Until 2026-12-14 the crawl was one job that saved everything at the very end. From Dec 3 every
// crawl (11 runs) was cancelled at its time limit, the one whose log was read inside the per-firm
// Google News search, and a cancelled run saved nothing: no firm was stamped as read after Dec 1 and no firm item reached
// the classifier. Now:
//   - firm sites are read in shards (a matrix in firm-watch.yml), most valuable firms first;
//   - each batch of firms is saved and stamped as soon as it is read (the checkpoint);
//   - a firm read in the last few hours is skipped, so a second run the same day resumes;
//   - every phase watches a deadline and stops cleanly, saving what it has.
// Pure functions only, so they can be tested.

const hash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };

/** "2/4" -> { index: 2, count: 4 }. Anything else is one shard holding everything. */
export function parseShard(text) {
  const m = String(text ?? '').match(/^(\d+)\/(\d+)$/);
  if (!m) return { index: 0, count: 1 };
  const count = Math.max(1, Number(m[2]));
  return { index: Number(m[1]) % count, count };
}

/** Which shard a firm belongs to. Depends only on its id, so it is the same on every run. */
export const shardOf = (firm, count) => hash(String(firm.id)) % Math.max(1, count);
export const inShard = (firm, shard) => shardOf(firm, shard.count) === shard.index;

// Sponsors carry a tier (1 = most active). Advisors, lenders and trade sources have none; their
// closed-deal pages are worth about as much as a tier 2 sponsor's news page.
const tierOf = (f) => f.watch_tier ?? (f.watchlist ? 4 : 2.5);
const scrapedAt = (f) => (f.last_scraped_at ? Date.parse(f.last_scraped_at) || 0 : 0);

/**
 * The order firms are read in: those with deals in our tracker lately first (more deals, earlier),
 * then by tier, then whichever has waited longest (never read counts as longest).
 */
export function crawlOrder(firms) {
  return [...firms].sort((a, b) =>
    (b.recent_deals ?? 0) - (a.recent_deals ?? 0) || tierOf(a) - tierOf(b) || scrapedAt(a) - scrapedAt(b) || String(a.name).localeCompare(String(b.name)));
}

/** Firms not read in the last `hours`. This is what makes a second run the same day a resume. */
export function notFresh(firms, hours, now = Date.now()) {
  if (!hours) return firms;
  return firms.filter((f) => !f.last_scraped_at || now - scrapedAt(f) > hours * 3600_000);
}

/** A deadline for the whole run. `left()` is in ms; `over(reserve)` is true once less than `reserve` ms remain. */
export function deadline(minutes, start = Date.now(), clock = Date.now) {
  const end = start + minutes * 60_000;
  return { left: () => end - clock(), over: (reserveMs = 0) => clock() + reserveMs >= end };
}

/**
 * Watches a run of search requests to one service and says when to stop: when the service says
 * "slow down" (429), or when `limit` requests in a row came back with nothing usable (timeouts,
 * blocks). The Dec runs spent 80 minutes on 632 searches that should take 6.
 */
export function giveUp(limit = 8) {
  let bad = 0;
  const statuses = {};
  return {
    statuses,
    /** Record one response; returns true if the phase should stop now. */
    stop(res, usable) {
      statuses[res.status] = (statuses[res.status] || 0) + 1;
      bad = usable ? 0 : bad + 1;
      return res.status === 429 || bad >= limit;
    },
  };
}

/**
 * Which firms get a Google News search of their own first on this run. Google answers about 170
 * of these searches and then says 429 (first measured on 2026-12-14: 166 answered, then refused),
 * so the front of the list is all that is searched. Firms with deals in the tracker lately are
 * always at the front. The rest take turns: the list is rotated by `step` firms every `hours`,
 * so across a few runs every firm is searched instead of the same 170 each time.
 */
export function searchOrder(firms, now = Date.now(), { step = 150, hours = 4 } = {}) {
  const ordered = crawlOrder(firms);
  const hot = ordered.filter((f) => (f.recent_deals ?? 0) > 0);
  const rest = ordered.filter((f) => !((f.recent_deals ?? 0) > 0)).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (!rest.length) return hot;
  const at = (Math.floor(now / (hours * 3600_000)) * step) % rest.length;
  return [...hot, ...rest.slice(at), ...rest.slice(0, at)];
}
