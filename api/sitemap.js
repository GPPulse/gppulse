// sitemap.xml: the standing pages plus every issue that has gone out.

import { cleanDeals, isFirmName, ISSUE_LIST, issuePath, rankSponsors, sb, SITE, sponsorSlug } from "./_lib/core.js";

const PAGES = [["/", "daily", "1.0"], ["/archive", "daily", "0.9"], ["/deals", "daily", "0.9"], ["/sponsors", "daily", "0.8"], ["/comps", "daily", "0.8"], ["/pricing", "weekly", "0.8"], ["/funds", "daily", "0.8"], ["/people-moves", "daily", "0.7"], ["/deal-stats", "weekly", "0.6"], ["/about", "monthly", "0.6"], ["/tip", "monthly", "0.4"], ["/advertise", "monthly", "0.5"], ["/referrals", "monthly", "0.3"], ["/privacy", "yearly", "0.2"]];
const x = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function sitemapXml(issues, today = new Date().toISOString().slice(0, 10), firms = []) {
  const latest = issues[0]?.sent_at?.slice(0, 10) ?? today;
  const urls = [
    ...PAGES.map(([p, freq, pri]) => `<url><loc>${x(SITE.url + p)}</loc>${freq === "daily" ? `<lastmod>${latest}</lastmod>` : ""}<changefreq>${freq}</changefreq><priority>${pri}</priority></url>`),
    ...firms.map((f) => `<url><loc>${x(`${SITE.url}/sponsors/${f.slug}`)}</loc>${f.latest ? `<lastmod>${x(f.latest)}</lastmod>` : ""}<changefreq>weekly</changefreq><priority>0.6</priority></url>`),
    ...issues.map((n) => `<url><loc>${x(SITE.url + issuePath(n))}</loc>${n.sent_at ? `<lastmod>${x((n.updated_at ?? n.sent_at).slice(0, 10))}</lastmod>` : ""}<priority>0.7</priority></url>`),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

/** One sitemap entry per firm with two or more deals (one-deal pages are noindex), newest dated deal as its last-modified day. */
export function firmEntries(deals) {
  const seen = new Set();
  return rankSponsors(deals).filter((l) => l.deals.length >= 2 && isFirmName(l.sponsor)).map((l) => ({ slug: sponsorSlug(l.sponsor), latest: l.deals.map((d) => d.date).filter(Boolean).sort().pop() ?? null }))
    .filter((f) => f.slug.length >= 2 && !seen.has(f.slug) && seen.add(f.slug));
}

export default async function handler(_req, res) {
  const [issueRows, dealRows] = await Promise.all([sb(`${ISSUE_LIST}&limit=5000`), sb("deals?select=*&hidden=eq.false&order=announced_on.desc.nullslast&limit=2000")]);
  const issues = issueRows ?? [];
  const firms = firmEntries(cleanDeals(dealRows ?? []));
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=900, stale-while-revalidate=86400");
  res.status(200).send(sitemapXml(issues, undefined, firms));
}
