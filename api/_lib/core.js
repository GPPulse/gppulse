// Shared by the page, feed, sitemap and llms.txt functions.
//
// Why this exists: the site is a single-page app, so the HTML a crawler receives used to be an
// empty <div>. Google renders JavaScript eventually; Bing does sometimes; the crawlers behind
// ChatGPT, Claude and Perplexity do not at all. These functions put each page's real text, its
// title and description, its canonical address and its structured data into the HTML itself.
// Everyone gets the same document (no user-agent switching); the React app then takes over.

import builtShell from "./shell.generated.js";

export const SITE = {
  url: "https://thegppulse.com",
  name: "The GP Pulse",
  subscribeEmail: "subscribe@in.thegppulse.com",
  tagline: "The lower middle market, every weekday morning.",
  description:
    "A free weekday briefing for lower middle market private equity: the deals that never got a press release, announced deals with only the figures that were disclosed, sub-$1B funds in market, promotions and people moves. Written by a GP.",
  image: "https://thegppulse.com/og.png",
  // Add the X, LinkedIn and Instagram profile addresses here once they exist; they go into the
  // organization's structured data so search engines tie the accounts to the site.
  sameAs: ["https://x.com/TheGPPulse"],
};

export const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Only http(s) links from the database are printed as links. */
export const safeUrl = (u) => (typeof u === "string" && /^https?:\/\//i.test(u) ? u : null);

/** JSON-LD for a <script> tag: "<" escaped so a value can never close the tag. */
export const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, "\\u003c")}</script>`;

export const fmtMillions = (m) => {
  if (m === null || m === undefined || Number.isNaN(Number(m))) return "n/d";
  const n = Number(m);
  return n >= 1000 ? `$${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}B` : `$${Math.round(n)}M`;
};
export const fmtMultiple = (x) => (x === null || x === undefined || Number.isNaN(Number(x)) ? "n/d" : `${Number(x).toFixed(1)}x`);

export const DEAL_TYPE = { platform: "Platform", "add-on": "Add-on", exit: "Exit", recap: "Recap", growth: "Growth", "carve-out": "Carve-out", secondary: "Secondary", other: "Deal" };
export const FUND_STATUS = { launched: "In market", first_close: "First close", final_close: "Final close", oversubscribed: "Oversubscribed", other: "Update" };

/** "2026-11-23" or an ISO timestamp → "November 23, 2026" (calendar dates are not shifted by time zone). */
export function longDate(v, opts = { month: "long", day: "numeric", year: "numeric" }) {
  if (!v) return "";
  const s = String(v);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00Z`) : new Date(s);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { ...opts, timeZone: /^\d{4}-\d{2}-\d{2}$/.test(s) ? "UTC" : "America/New_York" });
}
export const shortDate = (v) => longDate(v, { month: "short", day: "numeric", year: "numeric" });

// ---- Sponsor names. Mirror of supabase/functions/_shared/sponsor.ts; a test holds the two together.
export function splitSponsors(s) {
  return String(s ?? "").split(/\s*;\s*|\s+and\s+(?=[A-Z])|\s*\/\s*/).map((x) => x.replace(/\s*\(.*?\)\s*$/, "").trim()).filter((x) => x.length > 1);
}
export function sponsorKey(name) {
  return name.toLowerCase().replace(/&/g, " and ").replace(/[.,]/g, " ")
    .replace(/\b(llc|l\.?p\.?|inc|the|partners|capital|equity|group|management|private|investments?|holdings|advisors|company|co)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim() || name.toLowerCase().trim();
}
/** The address of a firm's own page: its name as printed, lower-cased, hyphenated. Mirror of src/lib/league.ts. */
export const sponsorSlug = (name) => String(name ?? "").toLowerCase().replace(/&/g, " and ").normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
/** A sponsor field that is a firm's name, not a phrase the extractor left behind ("X's sponsor Y"). */
export const isFirmName = (name) => { const n = String(name ?? "").trim(); return n.length >= 2 && n.length <= 60 && !/['’]s?\s|\bsponsor\b|\bbacked\b|\bportfolio\b/i.test(n); };
/** Lower-case, hyphenated text for an address. */
export const slugify = (s) => String(s ?? "").toLowerCase().replace(/&/g, " and ").normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
/**
 * The name printed beside a link to an announcement. The tracker stores the name of the feed a row
 * came in on ("Google News — LMM deal sweep", "PR Newswire — M&A"); readers get the publisher only.
 */
export function sourceLabel(d) {
  const raw = String(d?.source ?? "").split(/\s+[—–-]\s+/)[0].replace(/\s*\(\d+\)\s*$/, "").trim();
  if (!raw || /^(google|bing)\s+news$/i.test(raw) || /^web search$/i.test(raw)) {
    try { const h = new URL(d?.source_url).hostname.replace(/^www\./, ""); return /(^|\.)google\.com$|(^|\.)bing\.com$/.test(h) ? "News report" : h; } catch { return raw ? "News report" : ""; }
  }
  return raw;
}

// ---- Proof for the signup box: how many deals went into the tracker today and this week.
const centralDay = (now) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(now);
/** { today, week } counted on the day a deal entered the tracker (Central time). Rows as cleanDeals returns them. */
export function proofCounts(rows, now = new Date()) {
  const today = centralDay(now), from = centralDay(new Date(now.getTime() - 6 * 86400000));
  let t = 0, w = 0;
  for (const d of rows ?? []) {
    if (!d || d.hidden || d.duplicate_of) continue;
    const seen = d.first_seen_on ?? String(d.created_at ?? "").slice(0, 10);
    if (!seen) continue;
    if (seen === today) t++;
    if (seen >= from && seen <= today) w++;
  }
  return { today: t, week: w };
}
/** The sentence under the signup heading, or "" when there is nothing to count. Never a made-up number. */
export function proofLine(p) {
  if (!p || !p.week) return "";
  const n = (c) => `${c} deal${c === 1 ? "" : "s"}`;
  return p.today ? `${n(p.today)} added to the tracker today, ${p.week} in the last 7 days.` : `${n(p.week)} added to the tracker in the last 7 days.`;
}
let proofCache = null;
/** Counts for pages that do not load the tracker themselves; kept for five minutes. */
export async function loadProof(now = new Date()) {
  if (proofCache && now.getTime() - proofCache.at < 300000) return proofCache.value;
  const rows = await sb("deals?select=first_seen_on,created_at,duplicate_of,hidden&hidden=eq.false&order=created_at.desc&limit=600");
  if (!rows) return null;
  proofCache = { at: now.getTime(), value: proofCounts(rows, now) };
  return proofCache.value;
}
export const _resetProof = () => { proofCache = null; };

/**
 * A working signup form in the page's own HTML. With JavaScript it subscribes in place (see
 * signupClient); without, it hands the address to the form on the home page.
 * source: the form's name, stored on the subscriber ("deal", "roundup", "sponsor", "issue", ...).
 */
export function signupBox({ source = "page", proof = null, heading = "Get tomorrow's issue.", id = "" } = {}) {
  const line = proofLine(proof);
  return `<div class="sub"${id ? ` id="${id}"` : ""}><strong class="h">${esc(heading)}</strong><span>The GP Pulse is a free weekday email on lower middle market private equity.${line ? ` ${esc(line)}` : ""}</span><form data-sub="${esc(source)}" action="/#subscribe" method="get"><input type="email" name="email" required placeholder="you@yourfirm.com" autocomplete="email" aria-label="Email address"><input type="text" name="company_site" tabindex="-1" autocomplete="off" aria-hidden="true" class="hp"><button type="submit">Subscribe free</button></form><span class="m">Free. Weekday mornings at 6:00am ET. One click to leave. <a href="/sample">See a sample issue</a>.</span><span class="m">Or send a blank email to <a href="mailto:${SITE.subscribeEmail}?subject=Subscribe">${SITE.subscribeEmail}</a>.</span></div>`;
}

/** "Forward this": a mail link that carries the page's address, and the address itself to copy. */
export function forwardBlock(path, title) {
  const url = `${SITE.url}${path}`;
  const mail = `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(`Thought you would want to see this, from The GP Pulse:\n\n${url}\n\nIt is a free weekday email on lower middle market private equity. Subscribe: ${SITE.url}/?utm_source=forward\nSite blocked at work? Send a blank email to ${SITE.subscribeEmail} instead.`)}`;
  return `<div class="fw"><strong>Forward this.</strong> Know someone who works on deals this size? <a href="${esc(mail)}">Email them this page</a>, or copy the link: <code>${esc(url)}</code></div>`;
}

/**
 * Runs in the browser (it is printed into the page with toString). Remembers the campaign and the
 * referral code a visitor arrived with, the same way src/lib/attribution.ts does, and sends a
 * signup from any form marked data-sub to the same endpoint the app's own form uses.
 */
export function signupClient(U, K, win) {
  var w = win || window, doc = w.document, q = new w.URLSearchParams(w.location.search);
  function clean(s) { return (s || "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24); }
  var src = clean(q.get("utm_source")), camp = clean(q.get("utm_campaign")), tag = src ? (camp ? src + ":" + camp : src) : "";
  var ref = (q.get("ref") || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  try {
    if (tag) w.sessionStorage.setItem("gpp_campaign", tag); else tag = w.sessionStorage.getItem("gpp_campaign") || "";
    if (ref) w.sessionStorage.setItem("gpp_ref", ref); else ref = w.sessionStorage.getItem("gpp_ref") || "";
  } catch (e) { /* private mode */ }
  doc.addEventListener("submit", function (e) {
    var f = e.target, name = f && f.getAttribute && f.getAttribute("data-sub");
    if (!name || !U || !K || !w.fetch) return;
    var input = f.querySelector("input[type=email]"), email = (input.value || "").toLowerCase().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return;
    e.preventDefault();
    var button = f.querySelector("button");
    if (button) button.disabled = true;
    var source = (tag ? name.slice(0, 16) + "|" + tag : name).slice(0, 60);
    w.fetch(U + "/functions/v1/manage-subscribers", {
      method: "POST", headers: { "content-type": "application/json", apikey: K, authorization: "Bearer " + K },
      body: JSON.stringify({ action: "add", email: email, referral_code: ref || undefined, source: source, company_site: (f.querySelector("input[name=company_site]") || {}).value || undefined }),
    }).then(function (r) { return r.json().then(function (j) { if (!r.ok || !j || j.error) throw new Error("x"); return j; }); }).then(function (j) {
      var box = f.parentNode, code = j.subscriber && j.subscriber.referral_code, existing = j.message === "Subscriber already exists";
      var add = function (tagName, text, parent) { var el = doc.createElement(tagName); el.textContent = text; (parent || box).appendChild(el); return el; };
      while (box.firstChild) box.removeChild(box.firstChild);
      add("strong", existing ? "You're already on the list." : "You're in. The next issue arrives at 6:00am ET on the next weekday.").className = "h";
      if (!existing) add("span", "A short welcome note is on its way. Drag it to Primary so issues do not land in Promotions.");
      if (code && /^[A-Za-z0-9_-]+$/.test(code)) {
        var p = add("p", "Know someone who should read this? Your referral link: ");
        add("code", "https://thegppulse.com/?ref=" + code, p);
        var a = add("a", "Track your referrals", add("p", ""));
        a.href = "/referrals?code=" + code;
      }
    }).catch(function () { w.location.href = "/?email=" + encodeURIComponent(email) + "#subscribe"; });
  });
}

const companyKey = (name) =>
  String(name ?? "").toLowerCase().replace(/&/g, " and ").replace(/\b(llc|l\.?p\.?|inc|corp|corporation|the|holdings|company|co|group)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Deals fit to print in a public table. The tracker has known problems until the integrity
 * migration is applied: undated links from a sponsor's news archive (address carries a past year)
 * and the same company entered twice. Drop the first, collapse the second, and say when a date is
 * not known instead of printing the day we happened to find it.
 */
export function cleanDeals(rows) {
  const seen = new Set();
  const out = [];
  for (const d of rows ?? []) {
    if (!d || d.hidden || d.duplicate_of) continue;
    if (!d.sponsor || !d.target || /^\(?unnamed\)?$/i.test(String(d.target).trim())) continue;
    const built = Number(String(d.created_at ?? "").slice(0, 4)) || new Date().getUTCFullYear();
    const inUrl = /\/(20\d{2})(?:\/|-)/.exec(d.source_url ?? "");
    if (inUrl && Number(inUrl[1]) < built) continue;
    const key = `${companyKey(d.target)}|${d.deal_type === "exit" ? "exit" : "in"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // A date is unknown when the row says so and the date is only the day the row was made. A row
    // marked unknown whose date is earlier than that was dated by whoever entered it: keep it.
    const entered = d.announced_on && String(d.announced_on) < String(d.created_at ?? "").slice(0, 10);
    out.push({ ...d, date: d.date_known === false && !entered ? null : d.announced_on });
  }
  return out;
}

/** Sponsors ranked by tracked deals; co-sponsors each get credit, spellings of one firm merge. */
export function rankSponsors(deals) {
  const by = new Map();
  for (const d of deals) {
    for (const name of new Set(splitSponsors(d.sponsor))) {
      const k = sponsorKey(name);
      const e = by.get(k) ?? { names: new Map(), deals: [] };
      e.names.set(name, (e.names.get(name) ?? 0) + 1);
      e.deals.push(d);
      by.set(k, e);
    }
  }
  const lines = [];
  for (const e of by.values()) {
    const sponsor = [...e.names.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
    const n = (t) => e.deals.filter(t).length;
    lines.push({
      sponsor, deals: e.deals,
      platforms: n((d) => d.deal_type === "platform" || d.deal_type === "carve-out"),
      addOns: n((d) => d.deal_type === "add-on"),
      exits: n((d) => d.deal_type === "exit"),
      quiet: n((d) => Boolean(d.below_radar)),
    });
  }
  return lines.sort((a, b) => b.deals.length - a.deals.length || a.sponsor.localeCompare(b.sponsor));
}

/** An abort signal that fires after `ms`. */
export function deadline(ms) {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

// ---- Database: read-only, with the site's public key, the same rows the pages themselves read.
export async function sb(query, { timeoutMs = 4500 } = {}) {
  const base = process.env.VITE_SUPABASE_URL, key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!base || !key) return null;
  try {
    const r = await fetch(`${base}/rest/v1/${query}`, { headers: { apikey: key, authorization: `Bearer ${key}` }, signal: deadline(timeoutMs) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

export const ISSUE_LIST = "newsletters?select=id,slug,subject,preheader,issue_number,edition,sent_at,updated_at&status=eq.sent&order=sent_at.desc";
export const issuePath = (n) => `/archive/${encodeURIComponent(n.slug ?? n.id)}`;

// ---- The app shell (the built index.html), with two marked slots we fill per page.
const HEAD = /<!--seo:head-->[\s\S]*?<!--\/seo:head-->/;
const BODY = /<!--seo:body-->[\s\S]*?<!--\/seo:body-->/;
let shellCache = null;

/** Hosts this site is served from. The shell is only ever fetched from one of them. */
export const ownHost = (host) => /^(www\.)?thegppulse\.com$|^gppulse[a-z0-9-]*\.vercel\.app$|^localhost(:\d+)?$/i.test(String(host ?? ""));

/**
 * The Content-Security-Policy for a server-rendered page. Scripts run only from this site, plus the
 * two small inline scripts that carry this response's nonce. Nothing may frame the site, and forms
 * post only to it.
 */
export function csp(nonce) {
  let db = "https://*.supabase.co";
  try { db = new URL(process.env.VITE_SUPABASE_URL).origin; } catch { /* keep the wildcard */ }
  return [
    "default-src 'self'",
    `script-src 'self'${nonce ? ` 'nonce-${nonce}'` : ""}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    `connect-src 'self' ${db} ${db.replace(/^https:/, "wss:")}`,
    "frame-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "manifest-src 'self'",
    "upgrade-insecure-requests",
  ].join("; ");
}
/** Marks the page's inline scripts (the ones with no attributes) with this response's nonce. */
export const withNonce = (html, nonce) => String(html).replace(/<script>/g, `<script nonce="${nonce}">`);

export async function loadShell(host) {
  if (shellCache) return shellCache;
  // 1) Written into the function bundle by scripts/postbuild.mjs during the Vercel build.
  if (typeof builtShell === "string" && HEAD.test(builtShell)) return (shellCache = builtShell);
  // 2) The same file as a static asset of this deployment.
  if (ownHost(host)) {
    try {
      const r = await fetch(`https://${host}/shell.html`, { signal: deadline(3000) });
      const t = r.ok ? await r.text() : "";
      if (HEAD.test(t)) return (shellCache = t);
    } catch { /* fall through */ }
  }
  return null;
}

/** For tests. */
export const _setShell = (s) => { shellCache = s; };

const NAV = [["/deals", "Deals"], ["/sponsors", "Sponsors"], ["/comps", "Comps"], ["/pricing", "Loan pricing"], ["/funds", "Funds"], ["/people-moves", "People"], ["/archive", "Archive"], ["/about", "About"]];
const FOOT = [["/best-private-equity-newsletters", "PE newsletters compared"], ["/deals/roundups", "Weekly roundups"], ["/sample", "Sample issue"], ["/deal-stats", "Index"], ["/tip", "Send a tip"], ["/referrals", "Referrals"], ["/privacy", "Privacy"], ["/feed.xml", "RSS"]];

// Shown until the app starts, and for good to readers and crawlers that do not run JavaScript.
// If the app has not started after four seconds (a blocked script, a failed download), it comes back.
const STYLE = `<style>#ssr{--ink:#000;--green:#0f5c3e;--ledger:#eaf0eb;--rule:#d4d4d4;max-width:820px;margin:0 auto;padding:0 20px 72px;font:17px/1.65 Lora,Georgia,"Times New Roman",serif;color:var(--ink);overflow-x:clip}#ssr header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 24px;padding:14px 0;margin:0 0 28px;background:#000;color:#fff;box-shadow:0 0 0 100vmax #000;clip-path:inset(0 -100vmax)}#ssr header>a{color:#fff;font:800 19px/1 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.02em;text-decoration:none}#ssr nav{font:14px/1.9 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;margin:0}#ssr nav a{margin-right:16px;color:inherit;text-decoration:none}#ssr nav a:hover{text-decoration:underline;text-underline-offset:4px}#ssr header nav a:last-child{margin-right:0;background:#fff;color:#000;padding:5px 12px}#ssr h1{font:800 clamp(30px,5.2vw,44px)/1.08 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.03em;margin:14px 0 18px;text-wrap:balance}#ssr h2{font:700 23px/1.25 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.015em;margin:40px 0 10px;border-top:2px solid #000;padding-top:14px}#ssr h3{font:700 17px/1.4 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;margin:22px 0 4px}#ssr table{border-collapse:collapse;width:100%;font:14px/1.45 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;font-variant-numeric:tabular-nums}#ssr th{font-weight:700;border-bottom:2px solid #000;white-space:nowrap}#ssr th,#ssr td{text-align:left;padding:9px 10px 9px 0;vertical-align:top}#ssr td{border-bottom:1px solid var(--rule)}#ssr tbody tr:hover td{background:var(--ledger)}#ssr .k{font:600 14px/1.4 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;color:var(--green);margin:0}#ssr .m{color:#555;font-size:14.5px}#ssr a{color:var(--green);text-decoration:underline;text-underline-offset:3px}#ssr a:focus-visible,#ssr button:focus-visible,#ssr input:focus-visible{outline:3px solid var(--green);outline-offset:2px}#ssr p{margin:12px 0}#ssr ul,#ssr ol{margin:10px 0 18px;padding-left:22px;list-style:revert}#ssr li{margin:7px 0}#ssr dd{margin:0 0 12px}#ssr .tw{overflow-x:auto}#ssr dl.f{display:grid;grid-template-columns:max-content 1fr;gap:8px 18px;margin:18px 0;padding:14px 16px;background:var(--ledger);font:15px/1.5 "Space Grotesk",ui-sans-serif,system-ui,sans-serif}#ssr dl.f dt{color:#444}#ssr dl.f dd{margin:0;font-weight:600}#ssr .sub{border:2px solid #000;padding:20px;margin:30px 0;background:#000;color:#fff;font:15.5px/1.5 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;box-shadow:8px 8px 0 0 var(--green)}#ssr .sub .h{display:block;font-size:21px;line-height:1.25;letter-spacing:-.01em;margin-bottom:4px}#ssr .sub form{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 10px}#ssr .sub input{flex:1 1 220px;min-width:0;height:48px;padding:0 14px;border:2px solid #fff;border-radius:0;background:#fff;color:#000;font:16px "Space Grotesk",ui-sans-serif,system-ui,sans-serif}#ssr .sub button{height:48px;padding:0 20px;border:2px solid #fff;background:var(--green);color:#fff;font:700 15.5px "Space Grotesk",ui-sans-serif,system-ui,sans-serif;cursor:pointer}#ssr .sub button:hover{background:#fff;color:#000}#ssr .sub button:disabled{opacity:.5}#ssr .sub span{display:block}#ssr .sub .m{color:#bdbdbd}#ssr .sub a{color:#fff}#ssr .sub code{color:#fff}#ssr .hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}#ssr code{font:13px ui-monospace,monospace;word-break:break-all}#ssr .dek{font:400 21px/1.4 Lora,Georgia,"Times New Roman",serif;color:#333;margin:0 0 8px}#ssr .st p{font-size:18.5px;line-height:1.7;margin:18px 0}#ssr .fw{border-top:1px solid var(--rule);margin-top:36px;padding-top:14px;font:14.5px/1.6 "Space Grotesk",ui-sans-serif,system-ui,sans-serif}#ssr footer{margin-top:48px}#ssr footer nav{margin:18px 0 6px}#ssr footer nav a{color:#000}.js #ssr{display:none}</style><script>(function(d){var e=d.documentElement;e.classList.add("js");setTimeout(function(){var r=d.getElementById("root");if(r&&d.getElementById("ssr"))e.classList.remove("js")},4000)})(document)</script>`;

function frame(main, page = {}) {
  const nav = (items) => items.map(([h, l]) => `<a href="${h}">${l}</a>`).join("");
  return `<div id="ssr"><header><a href="/"><strong>THE GP PULSE</strong></a><nav aria-label="Sections">${nav(NAV)}<a href="/#subscribe"><strong>Subscribe</strong></a></nav></header><main>${main}</main><footer><h2>Get tomorrow's issue</h2>${signupBox({ source: `${page.source ?? "page"}-foot`, proof: page.proof ?? null, heading: "Free. Weekdays at 6:00am ET.", id: page.static ? "subscribe" : "" })}<nav aria-label="More">${nav(FOOT)}</nav><p class="m">© ${new Date().getUTCFullYear()} The GP Pulse. Not investment advice. The editor's firm is excluded from coverage while its deals are live.</p></footer></div>`;
}

/** The signup script, with the public address and key of the database the app itself uses. */
function signupScript() {
  const j = (v) => JSON.stringify(v ?? "").replace(/</g, "\\u003c");
  return `<script>(${signupClient.toString()})(${j(process.env.VITE_SUPABASE_URL)},${j(process.env.VITE_SUPABASE_PUBLISHABLE_KEY)})</script>`;
}
// A static page is the server's HTML and nothing else: the app's script is taken out of the shell
// and the page is never hidden. Used for pages the app has no screen for (deals, roundups).
const APP_SCRIPT = /\s*<script type="module"[^>]*><\/script>|\s*<link rel="modulepreload"[^>]*>/g;
const HIDE = /\.js #ssr\{display:none\}|<script>\(function\(d\)\{var e=d\.documentElement[\s\S]*?<\/script>/g;

export const ORG = {
  "@type": "NewsMediaOrganization",
  "@id": `${SITE.url}/#org`,
  name: SITE.name,
  url: SITE.url,
  logo: { "@type": "ImageObject", url: SITE.image },
  description: SITE.description,
  ...(SITE.sameAs.length ? { sameAs: SITE.sameAs } : {}),
};

export const crumbs = (items) => ({
  "@context": "https://schema.org", "@type": "BreadcrumbList",
  itemListElement: items.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: SITE.url + path })),
});

/**
 * page: { path, title, description, main, type?, robots?, jsonld?, published?, modified?, image? }
 * Returns the full HTML document.
 */
export function document_(shell, page) {
  const url = SITE.url + (page.path === "/" ? "/" : page.path);
  const image = page.image ?? SITE.image;
  const head = [
    `<title>${esc(page.title)}</title>`,
    `<meta name="description" content="${esc(page.description)}">`,
    `<meta name="robots" content="${page.robots ?? "index, follow, max-image-preview:large, max-snippet:-1"}">`,
    page.robots?.includes("noindex") ? "" : `<link rel="canonical" href="${esc(url)}">`,
    `<meta property="og:site_name" content="${esc(SITE.name)}">`,
    `<meta property="og:type" content="${page.type ?? "website"}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta property="og:title" content="${esc(page.ogTitle ?? page.title)}">`,
    `<meta property="og:description" content="${esc(page.description)}">`,
    `<meta property="og:image" content="${esc(image)}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:locale" content="en_US">`,
    page.published ? `<meta property="article:published_time" content="${esc(page.published)}">` : "",
    page.modified ? `<meta property="article:modified_time" content="${esc(page.modified)}">` : "",
    page.type === "article" ? `<meta property="article:author" content="${esc(SITE.name)}">` : "",
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(page.ogTitle ?? page.title)}">`,
    `<meta name="twitter:description" content="${esc(page.description)}">`,
    `<meta name="twitter:image" content="${esc(image)}">`,
    `<link rel="alternate" type="application/rss+xml" title="The GP Pulse: new deals" href="${SITE.url}/deals/feed.xml">`,
    `<link rel="alternate" type="application/feed+json" title="The GP Pulse" href="${SITE.url}/feed.json">`,
    ...(page.jsonld ?? []).map(ld),
    page.static ? STYLE.replace(HIDE, "") : STYLE,
    signupScript(),
  ].filter(Boolean).join("\n    ");
  const body = frame(page.main, page);
  if (!shell) {
    // No shell to be had (should not happen in production): a plain, complete page beats an error.
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${head.replace(HIDE, "")}</head><body>${body}</body></html>`;
  }
  return (page.static ? shell.replace(APP_SCRIPT, "") : shell).replace(HEAD, () => head).replace(BODY, () => body);
}
