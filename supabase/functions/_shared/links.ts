// Links that are safe to put in an email. Spam filters score a message partly on where its
// links point: redirectors and shorteners (Bing's click tracker, Google News article ids, bit.ly)
// hide the destination and count against the sender. Everything the issue links to goes through
// mailLink(), so a redirector never reaches a reader.

const REDIRECTORS = /(^|\.)(news\.google\.com|google\.com|bing\.com|msn\.com|bit\.ly|t\.co|lnkd\.in|ow\.ly|tinyurl\.com|buff\.ly|dlvr\.it|feedproxy\.google\.com|trib\.al|goo\.gl)$/i;
const HOSTING = /(^|\.)(vercel\.app|netlify\.app|pages\.dev|herokuapp\.com|lovable\.app|lovableproject\.com)$/i;

const parse = (raw: string): URL | null => {
  try { return new URL(raw.trim().replace(/&amp;/g, "&")); } catch { return null; }
};

/** The address behind a click tracker, when the tracker carries it in the query string. */
export function unwrapRedirect(raw: string): string | null {
  const u = parse(raw);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  if (/(^|\.)bing\.com$/.test(host) || /(^|\.)msn\.com$/.test(host) || (/(^|\.)google\.com$/.test(host) && u.pathname === "/url")) {
    const inner = u.searchParams.get("url") ?? u.searchParams.get("q") ?? u.searchParams.get("u");
    const t = inner ? parse(inner) : null;
    if (t && /^https?:$/.test(t.protocol) && !REDIRECTORS.test(t.hostname)) return t.toString();
  }
  return null;
}

/**
 * The link to print, or null when there is no address a reader should be sent through.
 * Click trackers are unwrapped to the publisher's page; a redirector that cannot be unwrapped
 * (a Google News article id, a shortener) and a shared-hosting address return null, and the
 * caller prints the text without a link. Plain http is upgraded to https.
 */
export function mailLink(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let u = parse(raw);
  if (!u || !/^https?:$/.test(u.protocol)) return null;
  if (REDIRECTORS.test(u.hostname)) {
    const inner = unwrapRedirect(raw);
    u = inner ? parse(inner) : null;
    if (!u) return null;
  }
  if (HOSTING.test(u.hostname)) return null;
  u.protocol = "https:";
  return u.toString();
}

/** True for an address on a shared hosting domain (never a home for the letter's own links). */
export const isSharedHost = (raw: string): boolean => {
  const u = parse(raw);
  return !u || HOSTING.test(u.hostname);
};

/**
 * Marks the letter's links to our own site so a visit from the email shows up as one in the site's
 * analytics (utm_source=newsletter). Works on finished email HTML, where "&" in an address is
 * already written "&amp;". Left alone: links that carry a reader's token (unsubscribe, preferences),
 * partner links (/go/), links that already have a utm_source, and every outside link.
 */
export function tagSiteLinks(html: string, siteUrl: string, campaign: string): string {
  const site = siteUrl.replace(/\/$/, "");
  if (!site || isSharedHost(site)) return html;
  const tag = `utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=${encodeURIComponent(campaign)}`;
  const esc = site.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return html.replace(new RegExp(`href="(${esc}(?:[/?#][^"]*)?)"`, "g"), (whole, url: string) => {
    if (/utm_source=|unsubscribe|preferences|token=|\/go\//i.test(url)) return whole;
    const hash = url.indexOf("#");
    const base = hash >= 0 ? url.slice(0, hash) : url, frag = hash >= 0 ? url.slice(hash) : "";
    return `href="${base}${base.includes("?") ? "&amp;" : "?"}${tag}${frag}"`;
  });
}
