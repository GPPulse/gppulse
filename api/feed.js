// Feeds. Feed readers, news aggregators and several AI search crawlers pick up new pages from a
// feed faster than from a sitemap.
//   /feed.xml        issues, RSS          /feed.json        issues, JSON Feed 1.1
//   /deals/feed.xml  new deals, RSS       /deals/feed.json  new deals, JSON Feed 1.1

import { cleanDeals, DEAL_TYPE, ISSUE_LIST, issuePath, sb, SITE } from "./_lib/core.js";
import { dealDay, dealHeadline, dealPath } from "./_lib/tracker.js";

const x = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cdata = (s) => `<![CDATA[${String(s ?? "").replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;

export function feedXml(issues) {
  const items = issues.map((n) => {
    const url = SITE.url + issuePath(n);
    const lede = n.content?.editors_note;
    const body = [n.preheader ? `<p>${x(n.preheader)}</p>` : "", lede ? `<h3>${x(lede.headline)}</h3>${(lede.paragraphs ?? []).map((p) => `<p>${x(p)}</p>`).join("")}` : "", `<p><a href="${x(url)}">Read the full issue: deals, funds and people moves</a></p>`].join("");
    return `<item><title>${x(n.subject)}</title><link>${x(url)}</link><guid isPermaLink="true">${x(url)}</guid><pubDate>${new Date(n.sent_at).toUTCString()}</pubDate><dc:creator>${x(SITE.name)}</dc:creator><description>${x(n.preheader || lede?.paragraphs?.[0] || "")}</description><content:encoded>${cdata(body)}</content:encoded></item>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel>
<title>${x(SITE.name)}</title>
<link>${SITE.url}</link>
<atom:link href="${SITE.url}/feed.xml" rel="self" type="application/rss+xml"/>
<description>${x(SITE.description)}</description>
<language>en-us</language>
<image><url>${SITE.image}</url><title>${x(SITE.name)}</title><link>${SITE.url}</link></image>
${issues[0]?.sent_at ? `<lastBuildDate>${new Date(issues[0].sent_at).toUTCString()}</lastBuildDate>\n` : ""}${items.join("\n")}
</channel>
</rss>
`;
}

const noon = (day) => new Date(`${day}T12:00:00Z`);
const dealItems = (deals) => deals.filter((d) => dealPath(d) && dealDay(d)).sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))).slice(0, 60);
const dealText = (d) => d.summary || `${DEAL_TYPE[d.deal_type] ?? "Deal"}${d.sector ? `, ${d.sector}` : ""}${d.hq_state ? `, ${d.hq_state}` : ""}.`;
const dealTags = (d) => [DEAL_TYPE[d.deal_type] ?? "Deal", d.sector, d.hq_state].filter(Boolean);

/** RSS of the newest deals in the tracker, each linking its own page. */
export function dealFeedXml(deals) {
  const list = dealItems(deals);
  const items = list.map((d) => {
    const url = SITE.url + dealPath(d);
    return `<item><title>${x(dealHeadline(d))}</title><link>${x(url)}</link><guid isPermaLink="true">${x(url)}</guid><pubDate>${noon(dealDay(d)).toUTCString()}</pubDate><dc:creator>${x(SITE.name)}</dc:creator>${dealTags(d).map((t) => `<category>${x(t)}</category>`).join("")}<description>${x(dealText(d))}</description></item>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel>
<title>${x(SITE.name)}: lower middle market deals</title>
<link>${SITE.url}/deals</link>
<atom:link href="${SITE.url}/deals/feed.xml" rel="self" type="application/rss+xml"/>
<description>New lower middle market private equity deals as they enter The GP Pulse tracker: sponsor, company, type, sector and state.</description>
<language>en-us</language>
${list[0] ? `<lastBuildDate>${noon(dealDay(list[0])).toUTCString()}</lastBuildDate>\n` : ""}${items.join("\n")}
</channel>
</rss>
`;
}

const jsonFeed = (title, home, self, description, items) => JSON.stringify({ version: "https://jsonfeed.org/version/1.1", title, home_page_url: home, feed_url: self, description, language: "en-US", icon: SITE.image, authors: [{ name: SITE.name, url: SITE.url }], items }, null, 1);

/** JSON Feed of sent issues. */
export function feedJson(issues) {
  return jsonFeed(SITE.name, SITE.url, `${SITE.url}/feed.json`, SITE.description, issues.map((n) => {
    const url = SITE.url + issuePath(n), lede = n.content?.editors_note;
    return { id: url, url, title: n.subject, summary: n.preheader || lede?.paragraphs?.[0] || "", content_text: [n.preheader, lede?.headline, ...(lede?.paragraphs ?? []), `Read the full issue: ${url}`].filter(Boolean).join("\n\n"), date_published: new Date(n.sent_at).toISOString(), ...(n.updated_at ? { date_modified: new Date(n.updated_at).toISOString() } : {}) };
  }));
}
/** JSON Feed of the newest deals. */
export function dealFeedJson(deals) {
  return jsonFeed(`${SITE.name}: lower middle market deals`, `${SITE.url}/deals`, `${SITE.url}/deals/feed.json`, "New lower middle market private equity deals as they enter The GP Pulse tracker.", dealItems(deals).map((d) => {
    const url = SITE.url + dealPath(d);
    return { id: url, url, title: dealHeadline(d), content_text: dealText(d), date_published: noon(dealDay(d)).toISOString(), tags: dealTags(d), _deal: { sponsor: d.sponsor, target: d.target, type: d.deal_type ?? null, platform: d.platform ?? null, sector: d.sector ?? null, state: d.hq_state ?? null, announced_on: d.date ?? null } };
  }));
}

export default async function handler(req, res) {
  const kind = String(req.query?.kind ?? "issues"), json = String(req.query?.format ?? "") === "json";
  res.setHeader("Content-Type", json ? "application/feed+json; charset=utf-8" : "application/rss+xml; charset=utf-8");
  if (kind === "deals") {
    const rows = await sb("deals?select=*&hidden=eq.false&order=created_at.desc&limit=300");
    res.setHeader("Cache-Control", rows ? "public, max-age=0, s-maxage=900, stale-while-revalidate=86400" : "no-store");
    const deals = cleanDeals(rows ?? []);
    res.status(200).send(json ? dealFeedJson(deals) : dealFeedXml(deals));
    return;
  }
  const issues = (await sb(`${ISSUE_LIST.replace("updated_at", "updated_at,content")}&limit=30`)) ?? [];
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=900, stale-while-revalidate=86400");
  res.status(200).send(json ? feedJson(issues) : feedXml(issues));
}
