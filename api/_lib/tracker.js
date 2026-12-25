// Pages generated from the deal tracker: one page per deal, weekly and monthly roundups, and
// index pages by sector and by state. These answer the searches people type ("<sponsor> acquires
// <company>", "lower middle market deals this week", "private equity deals Texas") with a page of
// our own. They are plain server HTML: the React app is not loaded on them.

import { crumbs, DEAL_TYPE, esc, fmtMillions, fmtMultiple, forwardBlock, isFirmName, longDate, safeUrl, shortDate, signupBox, SITE, slugify, sourceLabel, splitSponsors, sponsorSlug, proofCounts, rankSponsors } from "./core.js";

const CTX = "https://schema.org";
const ID8 = /^[0-9a-f]{8}$/;

export const STATES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick", NL: "Newfoundland and Labrador", NS: "Nova Scotia", ON: "Ontario", PE: "Prince Edward Island", QC: "Quebec", SK: "Saskatchewan",
};

// ---- Addresses -------------------------------------------------------------------------------

const id8 = (d) => { const s = String(d?.id ?? "").slice(0, 8).toLowerCase(); return ID8.test(s) ? s : null; };
const buyers = (d) => { const n = splitSponsors(d.sponsor); return n.length ? n : [String(d.sponsor ?? "")]; };
const buyerText = (d) => buyers(d).join(" and ");

/** "/deals/etl-fund-scarborough-company-inc-e8afaba5", or null for a row without a usable id. */
export function dealPath(d) {
  const id = id8(d);
  if (!id || !d.sponsor || !d.target) return null;
  return `/deals/${slugify(`${buyerText(d)} ${d.target}`).slice(0, 70).replace(/-+$/, "") || "deal"}-${id}`;
}
/** The id at the end of a deal address, or null if the address is not shaped like one. */
export const dealIdFromSlug = (slug) => { const m = /(?:^|-)([0-9a-f]{8})$/.exec(String(slug ?? "")); return m ? m[1] : null; };

export const sectorSlug = (s) => slugify(s);
export const sectorPath = (s) => (s && s !== "Other" && sectorSlug(s) ? `/deals/sector/${sectorSlug(s)}` : null);
export const statePath = (code) => (STATES[String(code ?? "").toUpperCase()] ? `/deals/state/${String(code).toLowerCase()}` : null);

// ---- Dates -----------------------------------------------------------------------------------

/** The day a deal counts under: its announcement date when known, otherwise the day it entered the tracker. */
export const dealDay = (d) => d.date ?? d.first_seen_on ?? (d.created_at ? String(d.created_at).slice(0, 10) : null);
const addDays = (iso, n) => { const t = new Date(`${iso}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
/** The Monday of the week a date falls in. */
export function weekOf(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso ?? ""))) return null;
  const dow = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return addDays(iso, -((dow + 6) % 7));
}
export const monthOf = (iso) => (/^\d{4}-\d{2}/.test(String(iso ?? "")) ? String(iso).slice(0, 7) : null);
const monthName = (ym) => longDate(`${ym}-01`, { month: "long", year: "numeric" });

// ---- Wording ---------------------------------------------------------------------------------

/** One line for a deal. An exit is stated neutrally: the tracker does not always say which side the sponsor was on. */
export function dealHeadline(d) {
  const s = buyerText(d), t = d.target;
  switch (d.deal_type) {
    case "add-on": return d.platform ? `${d.platform} (${s}) acquires ${t}` : `${s} adds on ${t}`;
    case "growth": return `${s} invests in ${t}`;
    case "recap": return `${s} recapitalizes ${t}`;
    case "exit": return `${t}: exit involving ${s}`;
    case "platform": case "carve-out": return `${s} acquires ${t}`;
    default: return `${s} and ${t}`;
  }
}
const sponsorLinks = (d) => buyers(d).map((n) => (isFirmName(n) ? `<a href="/sponsors/${sponsorSlug(n)}">${esc(n)}</a>` : esc(n))).join(" and ");
const dealLink = (d, text) => { const p = dealPath(d); return p ? `<a href="${p}">${esc(text)}</a>` : esc(text); };
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const group = (d) => (d.deal_type === "add-on" ? 1 : d.deal_type === "exit" ? 2 : 0);
const GROUPS = ["Platforms and new investments", "Add-ons", "Exits"];

function mix(deals) {
  const n = (g) => deals.filter((d) => group(d) === g).length;
  return [[n(0), "platform or new investment", "platforms and new investments"], [n(1), "add-on", "add-ons"], [n(2), "exit", "exits"]].filter(([c]) => c).map(([c, one, many]) => `${c} ${c === 1 ? one : many}`).join(", ");
}
function top(deals, key, limit = 3) {
  const m = new Map();
  for (const d of deals) { const k = key(d); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
}

function dealTable(deals, { sector = true, state = true } = {}) {
  const rows = deals.map((d) => `<tr><td>${d.date ? esc(shortDate(d.date)) : "n/d"}</td><td>${sponsorLinks(d)}</td><td>${dealLink(d, d.target)}${d.platform ? ` <span class="m">for ${esc(d.platform)}</span>` : ""}</td><td>${esc(DEAL_TYPE[d.deal_type] ?? "Deal")}</td>${sector ? `<td>${esc(d.sub_sector || d.sector || "")}</td>` : `<td>${esc(d.sub_sector || "")}</td>`}${state ? `<td>${esc(d.hq_state ?? "")}</td>` : ""}</tr>`).join("");
  return `<div class="tw"><table><thead><tr><th>Date</th><th>Sponsor</th><th>Company</th><th>Type</th><th>${sector ? "Sector" : "Business"}</th>${state ? "<th>State</th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
function grouped(deals) {
  return GROUPS.map((name, g) => {
    const list = deals.filter((d) => group(d) === g);
    return list.length ? `<h2>${name} (${list.length})</h2>${dealTable(list)}` : "";
  }).join("");
}
const itemList = (name, deals) => ({ "@context": CTX, "@type": "ItemList", name, numberOfItems: deals.length, itemListElement: deals.slice(0, 100).map((d, i) => ({ "@type": "ListItem", position: i + 1, name: dealHeadline(d), ...(dealPath(d) ? { url: SITE.url + dealPath(d) } : {}) })) });
const collection = (path, name, description, extra = {}) => ({ "@context": CTX, "@type": "CollectionPage", "@id": `${SITE.url}${path}`, url: `${SITE.url}${path}`, name, description, isPartOf: { "@id": `${SITE.url}/#website` }, publisher: { "@id": `${SITE.url}/#org` }, inLanguage: "en-US", ...extra });
const NOTE = `<p class="m">A date of n/d means the announcement carried no date. Figures appear only when a party disclosed them. Counts are deals in our tracker, not every deal done.</p>`;
const byDay = (a, b) => (dealDay(b) ?? "").localeCompare(dealDay(a) ?? "");

// ---- One deal --------------------------------------------------------------------------------

/**
 * d: a row out of cleanDeals. ctx: { issues: sent issues that printed it, others: the sponsor's
 * other deals, proof: tracker counts for the signup box, story: the desk's full write-up of the
 * deal ({ headline, dek, body: [paragraphs], brief, created_at, updated_at }) when it has one }.
 * With a story the page is an article: headline, dek, the story, then the facts. Without one it
 * is the tracker's record of the deal, as before.
 */
// Stored notes sometimes say where a deal turned up. A deal page never does: such a note is left off.
const HOW = /tombstone|portfolio page|press release|our (file|archive)|found (on|via|it)|firm's (web)?site/i;
const discreet = (t) => (t && !HOW.test(t) ? t : null);

/** A story that can be printed: a headline and at least two paragraphs of text. */
export function storyOf(s) {
  if (!s || typeof s.headline !== "string" || !s.headline.trim()) return null;
  const body = (Array.isArray(s.body) ? s.body : []).filter((p) => typeof p === "string" && p.trim());
  return body.length >= 2 ? { ...s, headline: s.headline.trim(), body } : null;
}

export function dealPage(row, ctx = {}) {
  const d = { ...row, editor_take: discreet(row.editor_take), summary: row.summary && /tombstone|portfolio page/i.test(row.summary) ? null : row.summary };
  const path = dealPath(d);
  if (!path) return null;
  const head = dealHeadline(d);
  const type = DEAL_TYPE[d.deal_type] ?? "Deal";
  const day = dealDay(d);
  const stateName = STATES[String(d.hq_state ?? "").toUpperCase()];
  const what = d.sub_sector || (d.sector && d.sector !== "Other" ? d.sector : "");
  const figs = [d.enterprise_value_millions != null ? ["Enterprise value", fmtMillions(d.enterprise_value_millions)] : null, d.ebitda_millions != null ? ["EBITDA", fmtMillions(d.ebitda_millions)] : null, d.ev_ebitda_multiple != null ? ["EV/EBITDA", fmtMultiple(d.ev_ebitda_multiple)] : null].filter(Boolean);
  const src = sourceLabel(d);
  const issue = (ctx.issues ?? [])[0];
  const facts = [
    ["Sponsor", sponsorLinks(d)],
    d.platform ? ["Platform", esc(d.platform)] : null,
    ["Company", esc(d.target)],
    ["Type", esc(type)],
    ["Announced", d.date ? esc(longDate(d.date)) : "Date not stated"],
    d.sector && d.sector !== "Other" ? ["Sector", sectorPath(d.sector) ? `<a href="${sectorPath(d.sector)}">${esc(d.sector)}</a>` : esc(d.sector)] : null,
    d.sub_sector ? ["Business", esc(d.sub_sector)] : null,
    d.hq_state ? ["Location", statePath(d.hq_state) ? `<a href="${statePath(d.hq_state)}">${esc(stateName)}</a>` : esc(d.hq_state)] : null,
    d.seller ? ["Seller", esc(d.seller)] : null,
    d.advisors ? ["Advisors", esc(d.advisors)] : null,
    d.lender ? ["Lender", esc(d.lender)] : null,
    ...figs.map(([k, v]) => [k, esc(v)]),
    issue ? ["In the newsletter", `<a href="/archive/${encodeURIComponent(issue.slug ?? issue.id)}">Issue #${esc(issue.issue_number)}, ${esc(longDate(issue.sent_at))}</a>`] : null,
    d.below_radar ? ["Reported by", "The GP Pulse"] : src && safeUrl(d.source_url) ? ["Announcement", `<a href="${esc(d.source_url)}" rel="noopener nofollow">${esc(src)}</a>`] : null,
  ].filter(Boolean);
  const others = (ctx.others ?? []).filter((x) => x.id !== d.id && dealPath(x)).slice(0, 8);
  const wk = day ? weekOf(day) : null;
  const d1 = `${head}${what ? `, ${what}` : ""}${stateName ? ` (${stateName})` : ""}. ${type}${d.date ? `, announced ${longDate(d.date)}` : ""}. Sponsor, sector and disclosed terms from The GP Pulse deal tracker.`;
  const story = storyOf(ctx.story);
  const storyDay = story ? String(story.created_at ?? "").slice(0, 10) || day : null;
  // The story, with the signup box after its third paragraph when it runs longer than that.
  const paras = story ? story.body.map((p) => `<p>${esc(p)}</p>`) : [];
  const box = signupBox({ source: "deal", proof: ctx.proof, heading: story ? "Get stories like this one every weekday morning." : `Get deals like this one every weekday morning.` });
  const article = story ? `<p class="k"><a href="/deals">Deals</a> · ${esc(type)}${d.sector && d.sector !== "Other" ? ` · ${esc(d.sector)}` : ""}</p>
<h1>${esc(story.headline)}</h1>
${story.dek ? `<p class="dek">${esc(story.dek)}</p>` : ""}
<p class="m">The GP Pulse${storyDay ? ` · ${esc(longDate(storyDay))}` : ""}</p>
<div class="st">${paras.length > 5 ? `${paras.slice(0, 3).join("")}${box}${paras.slice(3).join("")}` : `${paras.join("")}${box}`}</div>
<h2>The deal at a glance</h2>
<dl class="f">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : "";
  const record = `<p class="k"><a href="/deals">Deal tracker</a> · ${esc(type)}</p>
<h1>${esc(head)}</h1>
${d.summary ? `<p>${esc(d.summary)}</p>` : ""}
${d.editor_take ? `<p><em>Our read:</em> ${esc(d.editor_take)}</p>` : ""}
<dl class="f">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
${figs.length ? "" : `<p class="m">No enterprise value or multiple was disclosed. We do not estimate.</p>`}
${box}`;
  const main = `${story ? article : record}
${others.length ? `<h2>More from ${esc(buyerText(d))}</h2><ul>${others.map((x) => `<li>${dealLink(x, dealHeadline(x))} <span class="m">${esc(DEAL_TYPE[x.deal_type] ?? "Deal")}${x.date ? `, ${esc(shortDate(x.date))}` : ""}</span></li>`).join("")}</ul>` : ""}
<h2>Related</h2>
<ul>${[
    wk ? `<li><a href="/deals/week/${wk}">Every deal from the week of ${esc(longDate(wk, { month: "long", day: "numeric" }))}</a></li>` : "",
    sectorPath(d.sector) ? `<li><a href="${sectorPath(d.sector)}">${esc(d.sector)} deals</a></li>` : "",
    statePath(d.hq_state) ? `<li><a href="${statePath(d.hq_state)}">Deals in ${esc(stateName)}</a></li>` : "",
    `<li><a href="/sponsors">Most active sponsors</a></li>`, `<li><a href="/deals">The full deal tracker</a></li>`,
  ].join("")}</ul>
${forwardBlock(path, story ? story.headline : head)}`;
  const published = storyDay ? `${storyDay}T12:00:00Z` : day ? `${day}T12:00:00Z` : undefined;
  const modified = story?.updated_at ?? d.updated_at ?? published;
  const title = story ? story.headline : head;
  const blurb = story ? (story.dek || story.brief || story.body[0]) : (d.summary || d1);
  return {
    path, static: true, type: "article", published, modified,
    title: `${title} | The GP Pulse`.length <= 70 ? `${title} | The GP Pulse` : title.slice(0, 70),
    ogTitle: title, description: (story ? blurb : d1).slice(0, 300), main, proof: ctx.proof, source: "deal",
    // A row with no summary and no story is a line in a table, not a page worth a search result.
    ...(d.summary || story ? {} : { robots: "noindex, follow" }),
    jsonld: [
      {
        "@context": CTX, "@type": "NewsArticle", "@id": `${SITE.url}${path}#article`, mainEntityOfPage: `${SITE.url}${path}`, headline: title.slice(0, 110), description: blurb.slice(0, 300), image: [SITE.image],
        ...(story ? { articleBody: story.body.join("\n\n"), wordCount: story.body.join(" ").split(/\s+/).length } : {}),
        ...(published ? { datePublished: published, dateModified: modified } : {}),
        author: [{ "@id": `${SITE.url}/#org`, "@type": "NewsMediaOrganization", name: SITE.name }], publisher: { "@id": `${SITE.url}/#org`, "@type": "NewsMediaOrganization", name: SITE.name, logo: { "@type": "ImageObject", url: SITE.image } },
        isAccessibleForFree: true, inLanguage: "en-US", articleSection: d.sector && d.sector !== "Other" ? d.sector : "Private equity",
        about: [...buyers(d).map((n) => ({ "@type": "Organization", name: n })), { "@type": "Organization", name: d.target, ...(stateName ? { address: { "@type": "PostalAddress", addressRegion: String(d.hq_state).toUpperCase() } } : {}) }],
      },
      crumbs([["Home", "/"], ["Deals", "/deals"], [d.target, path]]),
    ],
    cache: 3600,
  };
}

// ---- Roundups --------------------------------------------------------------------------------

/** Weeks and months that have deals, newest first: [{ key, count, latest }]. */
export function periods(deals, of) {
  const m = new Map();
  for (const d of deals) {
    const day = dealDay(d), k = day ? of(day) : null;
    if (!k) continue;
    const e = m.get(k) ?? { key: k, count: 0, latest: day };
    e.count++; if (day > e.latest) e.latest = day;
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.key.localeCompare(a.key));
}

function roundup(kind, key, all, today, proof) {
  const of = kind === "week" ? weekOf : monthOf;
  const list = periods(all, of);
  const i = list.findIndex((p) => p.key === key);
  if (i < 0) return null;
  const deals = all.filter((d) => { const day = dealDay(d); return day && of(day) === key; }).sort(byDay);
  const n = deals.length;
  const open = kind === "week" ? today <= addDays(key, 6) : today.slice(0, 7) === key;
  const label = kind === "week" ? `week of ${longDate(key)}` : monthName(key);
  const short = kind === "week" ? `Week of ${shortDate(key)}` : monthName(key);
  const path = `/deals/${kind}/${key}`;
  const sectors = top(deals, (d) => (d.sector && d.sector !== "Other" ? d.sector : null));
  const repeat = rankSponsors(deals).filter((l) => l.deals.length >= 2 && isFirmName(l.sponsor)).slice(0, 5);
  const priced = deals.filter((d) => d.enterprise_value_millions != null);
  const description = `${plural(n, "lower middle market private equity deal")} ${open ? "so far in" : "in"} the ${kind === "week" ? label : `month of ${label}`}: ${mix(deals)}. Sponsor, company, sector and state for each, with only the figures that were disclosed.`;
  const nav = [list[i + 1] ? `<a href="/deals/${kind}/${list[i + 1].key}">Earlier ${kind}</a>` : "", list[i - 1] ? `<a href="/deals/${kind}/${list[i - 1].key}">Later ${kind}</a>` : "", kind === "week" && monthOf(key) ? `<a href="/deals/month/${monthOf(key)}">${esc(monthName(monthOf(key)))}</a>` : "", `<a href="/deals/roundups">All roundups</a>`].filter(Boolean).join(" · ");
  const weeksIn = kind === "month" ? periods(deals, weekOf) : [];
  const main = `<p class="k"><a href="/deals/roundups">Roundups</a> · ${kind === "week" ? "Weekly" : "Monthly"}</p>
<h1>Lower middle market private equity deals, ${esc(label)}</h1>
<p><strong>${plural(n, "deal")}</strong> ${open ? "so far" : "in the tracker"}: ${esc(mix(deals))}.${sectors.length ? ` Most active sectors: ${sectors.map(([s, c]) => `${sectorPath(s) ? `<a href="${sectorPath(s)}">${esc(s)}</a>` : esc(s)} (${c})`).join(", ")}.` : ""}${repeat.length ? ` Sponsors with more than one: ${repeat.map((l) => `<a href="/sponsors/${sponsorSlug(l.sponsor)}">${esc(l.sponsor)}</a> (${l.deals.length})`).join(", ")}.` : ""}${priced.length ? ` ${plural(priced.length, "deal")} disclosed a price.` : ""}${open ? ` This page updates as deals are added.` : ""}</p>
${signupBox({ source: "roundup", proof, heading: "Get this list in your inbox, one morning at a time." })}
${grouped(deals)}
${weeksIn.length ? `<h2>By week</h2><ul>${weeksIn.map((w) => `<li><a href="/deals/week/${w.key}">Week of ${esc(longDate(w.key))}</a> <span class="m">${plural(w.count, "deal")}</span></li>`).join("")}</ul>` : ""}
${NOTE}
<p>${nav}</p>
${forwardBlock(path, `Lower middle market PE deals, ${label}`)}`;
  return {
    path, static: true, title: `Lower Middle Market PE Deals: ${short} | The GP Pulse`, ogTitle: `Lower middle market PE deals, ${label}: ${n} in the tracker`, description: description.slice(0, 300), main, proof, source: "roundup",
    modified: list[i].latest ? `${list[i].latest}T12:00:00Z` : undefined,
    ...(n < 3 ? { robots: "noindex, follow" } : {}),
    jsonld: [collection(path, `Lower middle market private equity deals, ${label}`, description), itemList(`Deals, ${label}`, deals), crumbs([["Home", "/"], ["Deals", "/deals"], ["Roundups", "/deals/roundups"], [short, path]])],
    cache: open ? 600 : 3600,
  };
}
export const weekPage = (key, all, today, proof) => (weekOf(key) === key ? roundup("week", key, all, today, proof) : null);
export const monthPage = (key, all, today, proof) => (/^\d{4}-\d{2}$/.test(key) ? roundup("month", key, all, today, proof) : null);

// ---- Sector and state ------------------------------------------------------------------------

export function sectorList(deals) { return top(deals, (d) => (sectorPath(d.sector) ? d.sector : null), 50).map(([name, count]) => ({ name, count, path: sectorPath(name) })); }
export function stateList(deals) { return top(deals, (d) => (statePath(d.hq_state) ? String(d.hq_state).toUpperCase() : null), 80).map(([code, count]) => ({ code, name: STATES[code], count, path: statePath(code) })); }

function slice(path, name, h1, lead, deals, proof, source, opts) {
  const n = deals.length;
  const sorted = [...deals].sort(byDay);
  const active = rankSponsors(deals).filter((l) => isFirmName(l.sponsor)).slice(0, 10);
  const latest = sorted.map(dealDay).filter(Boolean)[0];
  const description = `${plural(n, "lower middle market private equity deal")} ${lead} in The GP Pulse tracker: ${mix(deals)}. Sponsor, company and date for each, with only the figures that were disclosed.`;
  const main = `<p class="k"><a href="/deals/roundups">Roundups</a> · ${esc(source === "sector" ? "Sector" : "State")}</p>
<h1>${esc(h1)}</h1>
<p>The GP Pulse tracks <strong>${plural(n, "deal")}</strong> ${esc(lead)}: ${esc(mix(deals))}.${latest ? ` The most recent is dated ${esc(longDate(latest))}.` : ""}</p>
${signupBox({ source, proof, heading: `Get the next ${name} deal the morning we log it.` })}
${dealTable(sorted.slice(0, 200), opts)}
${active.length > 1 ? `<h2>Sponsors with the most ${esc(name)} deals in the tracker</h2><ol>${active.map((l) => `<li><a href="/sponsors/${sponsorSlug(l.sponsor)}">${esc(l.sponsor)}</a> <span class="m">${plural(l.deals.length, "deal")}</span></li>`).join("")}</ol>` : ""}
${NOTE}
<p><a href="/deals/roundups">All roundups, sectors and states</a> · <a href="/deals">Deal tracker</a> · <a href="/sponsors">Sponsors</a></p>`;
  return {
    path, static: true, title: `${name} Private Equity Deals: Lower Middle Market | The GP Pulse`.length <= 70 ? `${name} Private Equity Deals: Lower Middle Market | The GP Pulse` : `${name} Private Equity Deals | The GP Pulse`,
    ogTitle: h1, description: description.slice(0, 300), main, proof, source, modified: latest ? `${latest}T12:00:00Z` : undefined,
    ...(n < 3 ? { robots: "noindex, follow" } : {}),
    jsonld: [collection(path, h1, description), itemList(h1, sorted), crumbs([["Home", "/"], ["Deals", "/deals"], ["Roundups", "/deals/roundups"], [name, path]])],
    cache: 1800,
  };
}
export function sectorPage(slug, all, proof) {
  const s = sectorList(all).find((x) => sectorSlug(x.name) === slug);
  if (!s) return null;
  return slice(s.path, s.name, `${s.name}: lower middle market private equity deals`, `in ${s.name}`, all.filter((d) => d.sector === s.name), proof, "sector", { sector: false, state: true });
}
export function statePage(code, all, proof) {
  const c = String(code ?? "").toUpperCase();
  if (!STATES[c]) return null;
  const deals = all.filter((d) => String(d.hq_state ?? "").toUpperCase() === c);
  if (!deals.length) return null;
  return slice(statePath(c), STATES[c], `${STATES[c]}: lower middle market private equity deals`, `for companies based in ${STATES[c]}`, deals, proof, "state", { sector: true, state: false });
}

// ---- The hub: every roundup, sector and state -------------------------------------------------

export function hubPage(all, today, proof, title) {
  const weeks = periods(all, weekOf), months = periods(all, monthOf), sectors = sectorList(all), states = stateList(all);
  const description = "Weekly and monthly roundups of lower middle market private equity deals, plus every deal in The GP Pulse tracker by sector and by state.";
  const cur = weekOf(today);
  const main = `<p class="k"><a href="/deals">Deal tracker</a> · Roundups</p>
<h1>Lower middle market deals by week, month, sector and state</h1>
<p>Every deal in the tracker, cut four ways. Each roundup lists the sponsor, the company, the type and the state, with only the figures that were disclosed.</p>
${signupBox({ source: "roundup", proof, heading: "Or get them as they happen, every weekday morning." })}
${weeks.length ? `<h2>Weekly roundups</h2><ul>${weeks.slice(0, 26).map((w) => `<li><a href="/deals/week/${w.key}">Week of ${esc(longDate(w.key))}</a> <span class="m">${plural(w.count, "deal")}${w.key === cur ? " so far" : ""}</span></li>`).join("")}</ul>` : ""}
${months.length ? `<h2>Monthly roundups</h2><ul>${months.slice(0, 24).map((m) => `<li><a href="/deals/month/${m.key}">${esc(monthName(m.key))}</a> <span class="m">${plural(m.count, "deal")}</span></li>`).join("")}</ul>` : ""}
${sectors.length ? `<h2>By sector</h2><ul>${sectors.map((s) => `<li><a href="${s.path}">${esc(s.name)}</a> <span class="m">${plural(s.count, "deal")}</span></li>`).join("")}</ul>` : ""}
${states.length ? `<h2>By state and province</h2><ul>${states.map((s) => `<li><a href="${s.path}">${esc(s.name)}</a> <span class="m">${plural(s.count, "deal")}</span></li>`).join("")}</ul>` : ""}
<p><a href="/deals/feed.xml">RSS feed of new deals</a> · <a href="/deals/feed.json">JSON feed</a> · <a href="/deals">The full table</a></p>`;
  return {
    path: "/deals/roundups", static: true, title, description, main, proof, source: "roundup",
    jsonld: [collection("/deals/roundups", "Lower middle market deal roundups", description), crumbs([["Home", "/"], ["Deals", "/deals"], ["Roundups", "/deals/roundups"]])],
    cache: 900,
  };
}

/** Everything the sitemap needs from the tracker: [{ path, lastmod }]. Only pages we ask to be indexed. */
export function trackerEntries(all) {
  const weeks = periods(all, weekOf).filter((p) => p.count >= 3).map((p) => ({ path: `/deals/week/${p.key}`, lastmod: p.latest }));
  const months = periods(all, monthOf).filter((p) => p.count >= 3).map((p) => ({ path: `/deals/month/${p.key}`, lastmod: p.latest }));
  const latestIn = (f) => all.filter(f).map(dealDay).filter(Boolean).sort().pop() ?? null;
  const sectors = sectorList(all).filter((s) => s.count >= 3).map((s) => ({ path: s.path, lastmod: latestIn((d) => d.sector === s.name) }));
  const states = stateList(all).filter((s) => s.count >= 3).map((s) => ({ path: s.path, lastmod: latestIn((d) => String(d.hq_state ?? "").toUpperCase() === s.code) }));
  const deals = all.filter((d) => d.summary && dealPath(d)).map((d) => ({ path: dealPath(d), lastmod: String(d.updated_at ?? "").slice(0, 10) || dealDay(d) }));
  return { roundups: [...weeks, ...months, ...sectors, ...states], deals };
}

export { proofCounts };
