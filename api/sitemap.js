// /sitemap.xml is an index of four sitemaps: standing pages, issues, sponsors, and the pages
// built from the tracker (deals, roundups, sectors, states). Every entry carries the day it last
// changed, which is what tells a crawler to come back.

import { cleanDeals, isFirmName, ISSUE_LIST, issuePath, rankSponsors, sb, SITE, sponsorSlug } from "./_lib/core.js";
import { trackerEntries } from "./_lib/tracker.js";

const PAGES = [["/", "daily", "1.0"], ["/archive", "daily", "0.9"], ["/best-private-equity-newsletters", "monthly", "0.9"], ["/deals", "daily", "0.9"], ["/deals/roundups", "daily", "0.8"], ["/sponsors", "daily", "0.8"], ["/comps", "daily", "0.8"], ["/pricing", "weekly", "0.8"], ["/funds", "daily", "0.8"], ["/people-moves", "daily", "0.7"], ["/deal-stats", "weekly", "0.6"], ["/about", "monthly", "0.6"], ["/tip", "monthly", "0.4"], ["/advertise", "monthly", "0.5"], ["/referrals", "monthly", "0.3"], ["/privacy", "yearly", "0.2"]];
export const PARTS = ["pages", "issues", "sponsors", "deals"];
const x = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? "")) ? String(v).slice(0, 10) : null);
const urlset = (urls) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
const entry = (path, lastmod, extra = "") => `<url><loc>${x(SITE.url + path)}</loc>${day(lastmod) ? `<lastmod>${day(lastmod)}</lastmod>` : ""}${extra}</url>`;
const newest = (days) => days.map(day).filter(Boolean).sort().pop() ?? null;

const pageUrls = (latest) => PAGES.map(([p, freq, pri]) => entry(p, freq === "daily" ? latest : null, `<changefreq>${freq}</changefreq><priority>${pri}</priority>`));
const firmUrls = (firms) => firms.map((f) => entry(`/sponsors/${f.slug}`, f.latest, `<changefreq>weekly</changefreq><priority>0.6</priority>`));
const issueUrls = (issues) => issues.map((n) => entry(issuePath(n), n.sent_at ? n.updated_at ?? n.sent_at : null, `<priority>0.7</priority>`));

/** Everything in one file. Kept for feed readers and tools that ask for a flat sitemap (/sitemap-all.xml). */
export function sitemapXml(issues, today = new Date().toISOString().slice(0, 10), firms = [], tracker = { roundups: [], deals: [] }) {
  const latest = issues[0]?.sent_at?.slice(0, 10) ?? today;
  return urlset([...pageUrls(latest), ...firmUrls(firms), ...issueUrls(issues), ...tracker.roundups.map((e) => entry(e.path, e.lastmod)), ...tracker.deals.map((e) => entry(e.path, e.lastmod))]);
}

/** One of the four parts. */
export function sitemapPart(part, { issues = [], firms = [], tracker = { roundups: [], deals: [] }, today = new Date().toISOString().slice(0, 10) } = {}) {
  const latest = newest([issues[0]?.sent_at, ...tracker.deals.map((e) => e.lastmod)]) ?? today;
  if (part === "pages") return urlset([...pageUrls(latest), ...tracker.roundups.map((e) => entry(e.path, e.lastmod, `<changefreq>weekly</changefreq><priority>0.7</priority>`))]);
  if (part === "issues") return urlset(issueUrls(issues));
  if (part === "sponsors") return urlset(firmUrls(firms));
  if (part === "deals") return urlset(tracker.deals.map((e) => entry(e.path, e.lastmod, `<priority>0.5</priority>`)));
  return null;
}

/** The index: one line per part, each with the newest change inside it. */
export function sitemapIndex({ issues = [], firms = [], tracker = { roundups: [], deals: [] }, today = new Date().toISOString().slice(0, 10) } = {}) {
  const last = {
    pages: newest([issues[0]?.sent_at, ...tracker.roundups.map((e) => e.lastmod)]) ?? today,
    issues: newest(issues.map((n) => n.updated_at ?? n.sent_at)),
    sponsors: newest(firms.map((f) => f.latest)),
    deals: newest(tracker.deals.map((e) => e.lastmod)),
  };
  const lines = PARTS.filter((p) => p === "pages" || last[p]).map((p) => `<sitemap><loc>${SITE.url}/sitemap-${p}.xml</loc>${last[p] ? `<lastmod>${last[p]}</lastmod>` : ""}</sitemap>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${lines.join("\n")}\n</sitemapindex>\n`;
}

/** One sitemap entry per firm with two or more deals (one-deal pages are noindex), newest dated deal as its last-modified day. */
export function firmEntries(deals) {
  const seen = new Set();
  return rankSponsors(deals).filter((l) => l.deals.length >= 2 && isFirmName(l.sponsor)).map((l) => ({ slug: sponsorSlug(l.sponsor), latest: l.deals.map((d) => d.date).filter(Boolean).sort().pop() ?? null }))
    .filter((f) => f.slug.length >= 2 && !seen.has(f.slug) && seen.add(f.slug));
}

export default async function handler(req, res) {
  const part = String(req.query?.part ?? "");
  const [issueRows, dealRows] = await Promise.all([sb(`${ISSUE_LIST}&limit=5000`), sb("deals?select=*&hidden=eq.false&order=announced_on.desc.nullslast&limit=5000")]);
  const issues = issueRows ?? [];
  const deals = cleanDeals(dealRows ?? []);
  const data = { issues, firms: firmEntries(deals), tracker: trackerEntries(deals) };
  const body = part === "all" ? sitemapXml(issues, undefined, data.firms, data.tracker) : part ? sitemapPart(part, data) : sitemapIndex(data);
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  if (body === null) { res.status(404).send(`<?xml version="1.0" encoding="UTF-8"?>\n<error>No such sitemap</error>\n`); return; }
  // If the database did not answer, say so to caches: an empty sitemap must not be kept for a day.
  res.setHeader("Cache-Control", issueRows && dealRows ? "public, max-age=0, s-maxage=900, stale-while-revalidate=86400" : "no-store");
  res.status(200).send(body);
}
