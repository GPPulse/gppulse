// Email rendering for The GP Pulse. Table-based, inline-styled, 600px, built for Gmail,
// Outlook and Apple Mail on a phone first: no flex, no grid, no web fonts, no images of its own.
//
// The issue reads top to bottom as: masthead, a compact index strip, a three-line rundown,
// the Lede, then the deals as a ledger (platforms, add-ons, exits), funds, people and the rest.
// A section with nothing in it is not printed. What goes on each line is worked out in
// layout.ts, which the web issue page shares, so the archive shows what the inbox got.
//
// Client notes: Outlook on Windows ignores padding on <div> and <p>, so spacing is on <td> or
// is a margin; colors are inline for Gmail, and the classes (k, b, m, l, s, pg, card) exist
// only so the dark-mode block at the bottom of the <style> can repaint them in Apple Mail.

import { SUBSCRIBE_ADDRESS, SUBSCRIBE_MAILTO } from "./subscribe-address.ts";
import {
  Article,
  EditorItem,
  FundRow,
  MarketQuote,
  NewsletterContentV2,
  RadarItem,
  Scoreboard,
} from "./content.ts";
import { compactDeals, dealGroups, emailFunds, fundLedger, LedgerEntry, LedgerGroup, peopleByFirm, priceLine, publisher, quoteCells, rundown, storyOf, StripItem, TopItem } from "./layout.ts";
import { partnerLink } from "./partners.ts";
import { mailLink, tagSiteLinks } from "./links.ts";

export const escapeHtml = (s: string | null | undefined): string =>
  (s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const INK = "#111827";
const BODY = "#374151";
const MUTED = "#6b7280";
const LINE = "#e5e7eb";
const SOFT = "#f9fafb";
const PAGE = "#f4f4f4";
const UP = "#15803d";
const DOWN = "#b91c1c";

// System stacks only: every name here is installed on the platform that asks for it, and the
// last resort of each (Arial, Times New Roman) keeps the same proportions.
const SANS = "-apple-system,'Segoe UI',Roboto,Arial,sans-serif";
const SERIF = "Georgia,'Times New Roman',Times,serif";
const MONO = "'Courier New', Courier, monospace";

export interface IssueEmailOptions {
  siteUrl: string;
  issueNumber: number;
  issueDate: Date;
  subject: string;
  preheader: string | null;
  webUrl: string;
  unsubscribeUrl: string;
  preferencesUrl: string;
  referralUrl: string;
  referralCount: number;
  firstName: string | null;
  postalAddress: string;
  editorName: string;
  editorTitle: string;
  trackingPixel?: string;
  /** The issue's id, carried on partner links so a click is counted against the right issue. */
  newsletterId?: string | null;
  /** The editor's own draft (test send). Shows where each item came from and which are unconfirmed. Never set for subscribers. */
  editorView?: boolean;
  /** A desk mailbox for tips, printed in the closing block when set. Without it the block points to the tip form. */
  tipEmail?: string | null;
}

// Gmail clips a message at about 102,000 characters, which hides the footer and the unsubscribe
// link. An issue that would pass LIMIT is rendered again one step tighter until it fits:
// 1 drops fallback summaries, fund strategy lines and Friday's full scoreboard; 2 keeps a take
// only on the lead deal; 3 prints the first LEDGER_CAP deals and points to the web for the rest.
export const LIMIT = 90000;
const LEDGER_CAP = 40;
let tight = 0;

// ---- small building blocks --------------------------------------------------

const e = escapeHtml;
const DOT = ` <span class="m" style="color:${MUTED};">&middot;</span> `;

// Outside links go through mailLink: no redirectors, no shorteners, https only.
const link = (raw: string | null | undefined, text: string, bold = true, href = mailLink(raw)) =>
  href
    ? `<a href="${e(href)}" class="k" style="color:${INK};text-decoration:underline;${bold ? "font-weight:700;" : ""}">${e(text)}</a>`
    : `<span class="k" style="color:${INK};${bold ? "font-weight:700;" : ""}">${e(text)}</span>`;

const label = (text: string, size = 11, color = INK, cls = "k") =>
  `<span class="${cls}" style="font-size:${size}px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${color};">${e(text)}</span>`;

/** A section: a 2px rule, a small-caps label with an optional note beside it, then the body. */
const section = (name: string, sub: string | undefined, inner: string) => `
<tr><td style="padding:24px 20px 0 20px;font-family:${SANS};">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation"><tr><td class="rk" style="border-top:2px solid ${INK};padding:8px 0 10px 0;font-family:${SANS};">${label(name)}${sub ? `<span class="m" style="font-size:12px;color:${MUTED};">&nbsp;&nbsp;${e(sub)}</span>` : ""}</td></tr></table>
${inner}
</td></tr>`;

/**
 * Several small sections under one heading. Each part keeps its own name as a small label inside.
 * A part that is alone runs under its own name, so a quiet day reads exactly as it did.
 */
interface Part { name: string; sub?: string; body: string }
const grouped = (heading: string, parts: (Part | null)[]) => {
  const list = parts.filter((p): p is Part => Boolean(p?.body));
  if (!list.length) return "";
  if (list.length === 1) return section(list[0].name, list[0].sub, list[0].body);
  return section(heading, undefined, list.map((p, i) =>
    `<div style="margin:${i ? 18 : 0}px 0 6px 0;">${label(p.name, 10, MUTED, "m")}${p.sub ? `<span class="m" style="font-size:11px;color:${MUTED};">&nbsp;&nbsp;${e(p.sub)}</span>` : ""}</div>${p.body}`).join(""));
};

/** Rows of a ledger: one <tr> per item with a hairline under it. */
const rows = (items: string[]) =>
  items.length ? `<table width="100%" cellpadding="0" cellspacing="0" role="presentation">${items.map((h, i) => `<tr><td class="l" style="padding:${i ? 9 : 0}px 0 9px 0;border-bottom:1px solid ${LINE};font-family:${SANS};">${h}</td></tr>`).join("")}</table>` : "";

const text = (t: string | null | undefined, size = 13, top = 3, color = BODY, cls = "b") =>
  t ? `<div class="${cls}" style="margin-top:${top}px;font-size:${size}px;line-height:1.5;color:${color};">${e(t)}</div>` : "";

const take = (name: string, t: string | null | undefined) =>
  t ? `<div class="b" style="margin-top:4px;font-size:13px;line-height:1.5;color:${BODY};"><b class="k" style="color:${INK};">${e(name)}:</b> ${e(t)}</div>` : "";

// The detail box. Runs under the lead deal and under scoops, nowhere else.
const fileBox = (lines?: string[]) =>
  lines?.length
    ? `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin-top:8px;"><tr><td class="s l b" style="background-color:${SOFT};border:1px solid ${LINE};padding:8px 10px;font-family:${SANS};font-size:12px;line-height:1.55;color:${BODY};">${label("The file", 10, MUTED, "m")}${lines.map((l) => `<br>&bull; ${e(l)}`).join("")}</td></tr></table>`
    : "";

// Draft-only line: where an item came from. Subscribers never get one.
const draftNote = (show: boolean | undefined, parts: (string | null | undefined)[]) => {
  const t = parts.filter(Boolean).join("  ·  ");
  return show && t ? `<div style="font-size:11px;color:${DOWN};margin-top:4px;">Draft only: ${e(t)}</div>` : "";
};

// ---- top of the issue --------------------------------------------------------

function indexStrip(quotes: MarketQuote[]): string {
  const cells = quoteCells(quotes);
  if (!cells.length) return "";
  const html = cells
    .map((q) => `<span style="white-space:nowrap;"><span class="m" style="color:${MUTED};">${e(q.name)}</span> <b class="k" style="color:${INK};">${e(q.price)}</b> <span class="${q.flat ? "m" : q.up ? "up" : "dn"}" style="color:${q.flat ? MUTED : q.up ? UP : DOWN};">${e(q.delta)}</span></span>`)
    .join(" &nbsp;&nbsp; ");
  return `<tr><td class="s l" align="center" style="padding:8px 14px;border-top:1px solid ${LINE};background-color:${SOFT};font-family:${SANS};font-size:12px;line-height:1.75;">${html}</td></tr>`;
}

function rundownBlock(c: NewsletterContentV2): string {
  const lines = rundown(c);
  if (!lines.length) return "";
  return `<tr><td class="rk" style="padding:14px 20px 0 20px;border-top:2px solid ${INK};font-family:${SANS};">
${label(c.edition === "weekly" ? "This week" : "The rundown")}
${lines.map((l, i) => `<div class="k" style="margin-top:${i ? 4 : 6}px;font-size:14px;line-height:1.45;color:${INK};${i ? "" : "font-weight:700;"}">${e(l)}</div>`).join("")}
</td></tr>`;
}

/** "Read the full story →", to the deal's page on our own site. */
const storyLink = (site: string, path: string, top = 6) =>
  `<div class="k" style="margin-top:${top}px;font-family:${SANS};font-size:13px;line-height:1.5;color:${INK};"><a href="${e(`${site.replace(/\/$/, "")}${path}`)}" class="k" style="color:${INK};font-weight:700;text-decoration:underline;">Read the full story</a> &rarr;</div>`;

function lede(c: NewsletterContentV2, greeting: string, site = ""): string {
  const note = c.editors_note;
  if (!note) return "";
  const paras = (note.paragraphs ?? []).filter(Boolean)
    .map((p) => `<p class="k" style="font-family:${SERIF};font-size:16px;line-height:1.6;color:${INK};margin:12px 0 0 0;">${e(p)}</p>`)
    .join("");
  // The number goes first: price and multiple of the deal the Lede is about, worked out from the
  // tracker row so it prints even when the story leaves it for later.
  const lead = (c.deal_tracker ?? []).find((d) => d.featured);
  const price = lead && note.paragraphs?.length ? priceLine(lead) : [];
  const priceRow = price.length ? `<div class="k" style="margin-top:6px;font-family:${SANS};font-size:13px;font-weight:700;letter-spacing:0.3px;color:${INK};">${price.map(e).join(DOT)}</div>` : "";
  // The Lede is the short of it. When the desk wrote the deal up in full, the page is one click away.
  const story = site && note.paragraphs?.length ? storyOf(lead) ?? storyOf((c.below_radar ?? []).find((r) => r.lead)) : null;
  return section("The Lede", undefined, `${greeting ? `<div class="m" style="font-size:13px;color:${MUTED};margin-bottom:6px;">${greeting}</div>` : ""}<h2 class="k" style="font-family:${SERIF};font-size:23px;line-height:1.25;font-weight:700;color:${INK};margin:0;">${e(note.headline)}</h2>${priceRow}${paras}${story ? storyLink(site, story.path, 10) : ""}`);
}

// ---- deals -------------------------------------------------------------------

export function scoops(items: RadarItem[] | undefined, editorView = false): string {
  if (!items?.length) return "";
  return section("Below the Radar", "deals you won't read anywhere else", rows(items.map((r) => {
    const t = (r as RadarItem & { take?: string }).take;
    return `<div class="k" style="font-size:15px;line-height:1.4;font-weight:700;color:${INK};">${e(r.headline)}</div>${text(r.body, 13.5)}${take("Our read", t)}${fileBox(r.file)}${draftNote(editorView, [r.confirmed ? null : "UNCONFIRMED", r.found_via, r.source])}`;
  })));
}

/** One deal: the line (buyer, target, what it does), the data line under it, then a take if the desk wrote one. */
function dealEntry(x: LedgerEntry, editorView = false): string {
  const who = x.buyer ? `<b>${e(x.buyer)}</b>${x.via ? ` <span class="m" style="color:${MUTED};">via</span> ${e(x.via)}` : ""} ` : x.via ? `<b>${e(x.via)}</b> ` : "";
  const data = [`<b class="k" style="color:${INK};">${e(x.type)}</b>`, ...x.data.map(e)].join(DOT);
  return `<div class="k" style="font-size:15px;line-height:1.4;color:${INK};">${who}${e(x.verb)} ${link(x.deal.source_url, x.target)}${x.desc ? `<span class="b" style="color:${BODY};">, ${e(x.desc)}</span>` : ""}</div>
<div class="m" style="margin-top:3px;font-size:12px;line-height:1.5;color:${MUTED};">${data}</div>${tight >= 1 ? "" : text(x.note)}${tight >= 2 && !x.lead ? "" : take("Our read", x.take)}${fileBox(x.file)}${draftNote(editorView, [x.deal.source])}`;
}

function dealGroup(g: LedgerGroup, editorView = false): string {
  const items: string[] = [];
  for (const b of g.blocks) {
    if (b.kind === "sponsor") {
      // Several add-ons by one sponsor: its name once, the add-ons under it.
      const inner = b.entries.map((x, i) => `<tr><td class="l" style="padding:${i ? 8 : 6}px 0 0 12px;border-left:2px solid ${LINE};font-family:${SANS};">${dealEntry(x, editorView)}</td></tr>`).join("");
      items.push(`<div class="k" style="font-size:15px;line-height:1.4;color:${INK};"><b>${e(b.heading)}</b> <span class="m" style="font-size:12px;color:${MUTED};">&middot; ${b.entries.length} add-ons</span></div><table width="100%" cellpadding="0" cellspacing="0" role="presentation">${inner}</table>`);
    } else {
      b.entries.forEach((x, i) => items.push(`${b.kind === "sector" && i === 0 ? `<div style="margin-bottom:5px;">${label(b.heading ?? "", 10, MUTED, "m")}</div>` : ""}${dealEntry(x, editorView)}`));
    }
  }
  return `<div style="margin:14px 0 8px 0;font-size:13px;line-height:1.3;"><b class="k" style="color:${INK};">${e(g.label)}</b> <span class="m" style="color:${MUTED};">${g.count}${g.detail ? ` &middot; ${e(g.detail)}` : ""}</span></div>${rows(items)}`;
}

/** One picked deal: the line, the short facts under it, and the take's first sentence when it has one. */
function topEntry(t: TopItem, n: number, editorView = false, site = ""): string {
  const num = `<span class="m" style="color:${MUTED};">${n}.</span> `;
  const note = draftNote(editorView, [t.deal?.source ?? (t.scoop ? `${t.scoop.confirmed ? "" : "UNCONFIRMED · "}${t.scoop.found_via} · ${t.scoop.source}` : null)]);
  // A deal the desk wrote up: its headline, the facts line, the short version, and the way to the rest.
  if (t.story && site) {
    const href = `${site.replace(/\/$/, "")}${t.story.path}`;
    return `<div class="k" style="font-size:15px;line-height:1.4;color:${INK};">${num}<a href="${e(href)}" class="k" style="color:${INK};font-weight:700;text-decoration:none;">${e(t.story.headline)}</a></div>
<div class="m" style="margin-top:2px;font-size:12px;line-height:1.5;color:${MUTED};">${t.data.map(e).join(DOT)}</div><div class="b" style="margin-top:5px;font-family:${SERIF};font-size:14.5px;line-height:1.55;color:${BODY};">${e(t.story.brief)}</div>${storyLink(site, t.story.path, 5)}${note}`;
  }
  const line = t.kind === "scoop"
    // A scoop never links out: the page we found it on would say how we found it.
    ? `${num}<b class="k" style="color:${INK};">${e(t.lead)}</b>`
    : `${num}<b>${e(t.lead)}</b> ${link(t.url, t.target ?? "")}${t.desc ? `<span class="b" style="color:${BODY};">, ${e(t.desc)}</span>` : ""}`;
  return `<div class="k" style="font-size:15px;line-height:1.4;color:${INK};">${line}</div>
<div class="m" style="margin-top:2px;font-size:12px;line-height:1.5;color:${MUTED};">${t.data.map(e).join(DOT)}</div>${tight >= 2 ? "" : text(t.hook, 13, 2)}${note}`;
}

/** "Add-ons (17): Wind Point / Greens Master Lawn · HGGC / Alliger Financial, Tanglewood …" */
function strip(name: string, items: StripItem[], max = 12): string {
  if (!items.length) return "";
  const count = items.reduce((s, i) => s + i.targets.length, 0);
  const shown = items.slice(0, max);
  const left = items.slice(max).reduce((s, i) => s + i.targets.length, 0);
  const body = shown.map((i) => `${e(i.sponsor)} <span class="m" style="color:${MUTED};">/</span> ${e(i.targets.join(", "))}`).join(DOT);
  return `<div class="b" style="margin-top:12px;font-size:13px;line-height:1.6;color:${BODY};"><b class="k" style="color:${INK};">${e(name)} (${count}):</b> ${body}${left ? `${DOT}and ${left} more` : ""}</div>`;
}

/**
 * Deals for subscribers: the few worth reading, then every other deal as a name on a strip, then
 * a link to the full ledger on the web, which keeps every deal with its terms and advisors.
 */
function deals(c: NewsletterContentV2, weekly: boolean, webUrl: string, editorView = false, site = ""): string {
  const k = compactDeals(c);
  if (!k.total) return "";
  const picked = k.top.map((t, i) => topEntry(t, i + 1, editorView, site));
  const rest = k.addons.reduce((s, i) => s + i.targets.length, 0) + k.others.reduce((s, i) => s + i.targets.length, 0);
  const more = rest || k.total > k.top.length
    ? `<div class="k" style="margin-top:12px;font-size:14px;line-height:1.5;color:${INK};"><a href="${e(webUrl)}" class="k" style="color:${INK};font-weight:700;text-decoration:underline;">All ${k.total} deals ${weekly ? "this week" : "today"}, with terms and advisors</a> &rarr;</div>`
    : "";
  const body = (picked.length ? rows(picked) : "") + strip("Add-ons", k.addons) + strip(k.addons.length ? "Also" : "More deals", k.others) + more;
  const sub = `${k.total} ${weekly ? "this week" : "today"}${picked.length < k.total ? ` · ${picked.length} worth your time` : ""}`;
  return section(weekly ? "The week's deals" : "Deals", sub, body);
}

export function fullLedger(c: NewsletterContentV2, weekly: boolean, webUrl: string, editorView = false): string {
  const all = c.deal_tracker ?? [];
  const held = tight >= 3 ? Math.max(0, all.length - LEDGER_CAP) : 0;
  const groups = dealGroups(held ? all.slice(0, LEDGER_CAP) : all, weekly);
  if (!groups.length) return "";
  const n = groups.reduce((s, g) => s + g.count, 0) + held;
  const more = held ? `<div class="k" style="margin-top:12px;font-size:14px;line-height:1.5;color:${INK};">${held} more in <a href="${e(webUrl)}" class="k" style="color:${INK};font-weight:700;text-decoration:underline;">the full ledger online</a>.</div>` : "";
  // Weekdays: which platforms are stacking add-ons, as a short table under the day's deals.
  const sb = c.scoreboard;
  const watch = !weekly && sb && tight < 2 ? platformTable(sb) : "";
  const foot = watch ? `<div style="margin-top:16px;">${watch.replace("margin:10px 0 2px 0", "margin:0 0 2px 0").replace("Add-ons by platform", `Add-ons by platform, last ${sb!.window_days} days`)}</div>` : "";
  const body = groups.map((g) => dealGroup(g, editorView)).join("") + more + foot;
  // The first group's heading sits right under the section label.
  return section("Deals", `${n} ${weekly ? "this week" : "today"}`, body.replace("margin:14px 0 8px 0", "margin:0 0 8px 0"));
}

// ---- funds, people, the rest -------------------------------------------------

function funds(list: FundRow[], editorView = false, site = ""): Part | null {
  // The email carries the fund raises worth a line; the site's fund page keeps every one.
  const picked = emailFunds(list);
  const ledger = fundLedger(picked.shown);
  if (!ledger.length) return null;
  const more = picked.more && site ? `<div class="k" style="margin-top:10px;font-family:${SANS};font-size:13px;line-height:1.5;color:${INK};"><a href="${e(`${site.replace(/\/$/, "")}/funds`)}" class="k" style="color:${INK};font-weight:700;text-decoration:underline;">${picked.more} more in the fund tracker</a> &rarr;</div>` : "";
  const trs = ledger.map((f) => {
    const status = [f.status, f.over].filter(Boolean).join(" &middot; ");
    return `<tr>
<td class="l" valign="top" style="padding:8px 10px 8px 0;border-bottom:1px solid ${LINE};font-family:${SANS};font-size:14px;line-height:1.4;">${f.firm ? `<b class="k" style="color:${INK};">${e(f.firm)}</b> ${link(f.fund.source_url, f.name, false)}` : link(f.fund.source_url, f.name)}${tight >= 1 ? "" : text(f.sub, 12, 2, MUTED, "m")}${draftNote(editorView, [f.fund.source])}</td>
<td class="l" valign="top" align="right" style="padding:8px 0;border-bottom:1px solid ${LINE};font-family:${SANS};font-size:14px;line-height:1.4;white-space:nowrap;">${f.amount ? `<b class="k" style="color:${INK};">${e(f.amount)}</b>${f.against ? ` <span class="m" style="font-size:12px;color:${MUTED};">${e(f.against)}</span>` : ""}<br>` : ""}<span class="m" style="font-size:12px;color:${MUTED};">${status}</span></td>
</tr>`;
  }).join("");
  return { name: "Fund closes", sub: "raised against target", body: `<table width="100%" cellpadding="0" cellspacing="0" role="presentation">${trs}</table>${more}` };
}

function people(items: Article[]): Part | null {
  const groups = peopleByFirm(items);
  if (!groups.length) return null;
  const cell = `border-bottom:1px solid ${LINE};font-family:${SANS};font-size:13.5px;line-height:1.45;`;
  const trs = groups.map((g) => {
    const moves = g.moves.map((m) => link(m.url, m.text, false)).join("<br>");
    return g.firm
      ? `<tr><td class="l k" valign="top" width="38%" style="padding:7px 10px 7px 0;${cell}font-weight:700;color:${INK};">${e(g.firm)}</td><td class="l" valign="top" style="padding:7px 0;${cell}">${moves}</td></tr>`
      : `<tr><td class="l" colspan="2" style="padding:7px 0;${cell}">${moves}</td></tr>`;
  }).join("");
  return { name: "People", body: `<table width="100%" cellpadding="0" cellspacing="0" role="presentation">${trs}</table>` };
}

function stories(name: string, takeName: string, items: Article[], editorView = false): Part | null {
  if (!items?.length) return null;
  return { name, body: rows(items.map((a) =>
    `<div style="font-size:14.5px;line-height:1.4;">${link(a.source_url, a.title)}</div>${text(a.summary)}${take(takeName, a.why_it_matters)}${draftNote(editorView, [a.source])}`)) };
}

const scoreTable = (title: string, list: [string, string][]) =>
    list.length
      ? `<div style="margin:10px 0 2px 0;">${label(title, 10, MUTED, "m")}</div><table width="100%" cellpadding="0" cellspacing="0" role="presentation">${list.map(([a, b]) => `<tr><td class="l k" style="padding:5px 8px 5px 0;border-bottom:1px solid ${LINE};font-family:${SANS};font-size:13px;line-height:1.4;color:${INK};">${a}</td><td class="l k" align="right" style="padding:5px 0;border-bottom:1px solid ${LINE};font-family:${SANS};font-size:13px;font-weight:700;color:${INK};white-space:nowrap;">${b}</td></tr>`).join("")}</table>`
      : "";

/** Add-ons by platform: which platforms are stacking, over the scoreboard's window. */
const platformTable = (sb: Scoreboard) =>
  scoreTable("Add-ons by platform", (sb.platforms ?? []).map((p) => [`${e(p.platform)} <span class="m" style="color:${MUTED};">${e(p.sponsor)}</span>`, String(p.n)]));

function scoreboard(sb: Scoreboard | null | undefined, weekly: boolean): string {
  if (!sb) return "";
  const platforms = platformTable(sb);
  // Weekdays: the platform count runs at the foot of Deals (see deals()). The full tables run on Friday.
  if (!weekly) return "";
  if (tight >= 1) return platforms ? section("Platform watch", `last ${sb.window_days} days`, platforms.replace("margin:10px 0 2px 0", "margin:0 0 2px 0")) : "";
  const parts = [
    scoreTable("Busiest sponsors", (sb.sponsors ?? []).map((s) => [e(s.sponsor), String(s.n)])),
    scoreTable("Advisors by closings", (sb.banks ?? []).map((b) => [e(b.name), String(b.n)])),
    platforms,
    scoreTable("Sector pace: week against 4-week average", (sb.sectors ?? []).filter((s) => s.this_week || s.weekly_avg).map((s) => [e(s.sector), `${s.this_week} <span class="m" style="font-weight:400;color:${MUTED};">/ ${s.weekly_avg}</span>`])),
  ].filter(Boolean);
  if (!parts.length) return "";
  return section("The Scoreboard", `last ${sb.window_days} days`, parts.join("").replace("margin:10px 0 2px 0", "margin:0 0 2px 0"));
}

function editorItems(name: string, sub: string | undefined, items: EditorItem[]): Part | null {
  if (!items?.length) return null;
  return { name, sub, body: rows(items.map((it) =>
    `<div style="font-size:14.5px;line-height:1.4;">${link(it.url, it.headline)}</div>${text(it.body)}${text(it.attribution, 12, 3, MUTED, "m")}`)) };
}

function overheard(items: EditorItem[]): Part | null {
  if (!items?.length) return null;
  return { name: "Overheard", body: rows(items.map((it) =>
    `<div class="k" style="font-family:${SERIF};font-style:italic;font-size:15px;line-height:1.55;color:${INK};">&ldquo;${e(it.headline.trim().replace(/^["“”']+|["“”']+$/g, ""))}&rdquo;</div>${text(it.body)}${text(it.attribution, 12, 3, MUTED, "m")}`)) };
}

function theRead(c: NewsletterContentV2): string {
  const r = c.the_read;
  if (!r) return "";
  return section("The Read", "one piece worth your time", `<div style="font-size:15px;line-height:1.4;">${link(r.url, r.title)}</div>${text(publisher(r.source), 12, 2, MUTED, "m")}<div class="k" style="font-family:${SERIF};font-size:15px;line-height:1.6;color:${INK};margin-top:8px;">${e(r.take)}</div>`);
}

function weekendReads(c: NewsletterContentV2): string {
  const reads = c.weekend_reads ?? [];
  if (!reads.length) return "";
  return section("Weekend Reading", "the week's best long reads, picked by the desk", rows(reads.map((r, i) =>
    `<div style="margin-bottom:3px;">${label(`${String(i + 1).padStart(2, "0")} · ${r.publisher}${r.minutes ? ` · ${r.minutes} min` : ""}`, 10, MUTED, "m")}</div><div style="font-size:16px;line-height:1.35;">${link(r.url, r.title)}</div><div class="k" style="font-family:${SERIF};font-size:15px;line-height:1.6;color:${INK};margin-top:6px;">${e(r.note)}</div>`)));
}

// One-click reader question. Each option is a link carrying the reader's own token, so a vote
// is one tap and one vote per reader. Shown only when the issue carries a poll.
function pollBlock(c: NewsletterContentV2, o: IssueEmailOptions): string {
  const token = (o.preferencesUrl.match(/[?&]token=([^&]+)/) ?? [])[1] ?? "";
  let out = "";
  if (c.poll_result && c.poll_result.total > 0) {
    const r = c.poll_result;
    const trs = r.options.map((opt, i) => {
      const pct = Math.round((r.counts[i] / r.total) * 100);
      return `<tr><td class="k" style="padding:5px 0;font-family:${SANS};font-size:14px;color:${INK};">${e(opt)}</td><td class="k" align="right" style="padding:5px 0 5px 12px;font-family:${SANS};font-size:13px;font-weight:700;color:${INK};white-space:nowrap;">${pct}%</td></tr>
<tr><td colspan="2" style="padding:0 0 6px 0;"><table width="100%" cellpadding="0" cellspacing="0" role="presentation"><tr><td width="${Math.max(pct, 1)}%" style="background-color:${MUTED};height:6px;font-size:0;line-height:0;">&nbsp;</td><td class="l" style="background-color:${LINE};height:6px;font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>`;
    }).join("");
    out += section("Last week you said", `${r.total} answers`, `<div class="k" style="font-size:16px;font-weight:700;line-height:1.4;color:${INK};margin-bottom:8px;">${e(r.question)}</div><table width="100%" cellpadding="0" cellspacing="0" role="presentation">${trs}</table>`);
  }
  if (c.poll && token) {
    const p = c.poll;
    const links = p.options.map((opt, i) => `<tr><td style="padding:4px 0;"><a href="${e(`${o.siteUrl}/vote?p=${p.id}&o=${i}&t=${token}`)}" class="k rk" style="display:block;border:1px solid ${INK};padding:10px 14px;font-family:${SANS};font-size:14px;color:${INK};text-decoration:none;">${e(opt)}</a></td></tr>`).join("");
    out += section("One question", "one click", `<div class="k" style="font-size:16px;font-weight:700;line-height:1.4;color:${INK};margin-bottom:8px;">${e(p.question)}</div><table width="100%" cellpadding="0" cellspacing="0" role="presentation">${links}</table>${text("Answers are counted, never attributed. Results in next Tuesday's issue.", 12, 8, MUTED, "m")}`);
  }
  return out;
}

// ---- paid placements -----------------------------------------------------------
// Always labelled, always boxed apart from the reporting, never in the editor's voice.

function partnerUnits(c: NewsletterContentV2, o: IssueEmailOptions, placement: "presenting" | "mid"): string {
  const u = (c.partners ?? []).find((x) => x.placement === placement);
  if (!u) return "";
  const href = partnerLink(o.siteUrl, u, o.newsletterId);
  const name = placement === "presenting" ? "Presented by" : "A word from our partner";
  const logo = u.logo_url ? `<a href="${e(href)}"><img src="${e(u.logo_url)}" alt="${e(u.advertiser)}" height="28" style="height:28px;width:auto;display:block;margin:8px 0 0 0;border:0;"></a>` : "";
  return `
<tr><td style="padding:24px 20px 0 20px;"><table width="100%" cellpadding="0" cellspacing="0" role="presentation"><tr><td class="s l" style="padding:14px 16px;background-color:${SOFT};border:1px solid ${LINE};font-family:${SANS};">
${label(`${name} ${u.advertiser}`, 10, MUTED, "m")}
${logo}
${u.headline ? `<div style="font-size:17px;line-height:1.35;font-weight:700;margin-top:8px;"><a href="${e(href)}" class="k" style="color:${INK};text-decoration:none;">${e(u.headline)}</a></div>` : ""}
${text(u.body, 14, 6)}
<div style="margin-top:10px;font-size:13px;"><a href="${e(href)}" class="k" style="color:${INK};font-weight:700;text-decoration:underline;">${e(u.cta_text || "Learn more")} &rarr;</a></div>
</td></tr></table></td></tr>`;
}

function classifieds(c: NewsletterContentV2, o: IssueEmailOptions): string {
  const list = (c.partners ?? []).filter((x) => x.placement === "classified");
  if (!list.length) return "";
  const items = list.map((u) => {
    const href = partnerLink(o.siteUrl, u, o.newsletterId);
    return `<div class="b" style="font-size:13px;line-height:1.55;color:${BODY};"><a href="${e(href)}" class="k" style="color:${INK};font-weight:700;text-decoration:underline;">${e(u.headline || u.advertiser)}</a>: ${e(u.body)}</div>`;
  });
  return section("Classifieds · paid", undefined, `${rows(items)}<div style="font-size:11px;margin-top:8px;"><a href="${e(o.siteUrl)}/advertise" class="m" style="color:${MUTED};text-decoration:underline;">Put your firm in front of this list</a></div>`);
}

// ---- closing -----------------------------------------------------------------

// The standing asks, in one block: pass the letter on, and send us what closed. Bankers, lenders
// and sponsors want their closings seen and most never issue a release. The tip half is left off
// the Saturday reading edition.
function closingBlock(c: NewsletterContentV2, o: IssueEmailOptions): string {
  const site = o.siteUrl.replace(/\/$/, "");
  const shown = site.replace(/^https?:\/\//, "");
  const personal = /[?&]ref=[^&\s]+/.test(o.referralUrl);
  const a = (href: string, t: string) => `<a href="${e(href)}" class="k" style="color:${INK};font-weight:700;text-decoration:underline;">${e(t)}</a>`;
  const next = o.referralCount < 3 ? 3 : o.referralCount < 10 ? 10 : o.referralCount < 25 ? 25 : null;
  const forward = `<div class="k" style="font-size:14px;line-height:1.55;color:${INK};"><b>Forward this to a colleague.</b> They can subscribe free at ${a(`${site}/#subscribe`, shown)}, or by sending a blank email to ${a(SUBSCRIBE_MAILTO, SUBSCRIBE_ADDRESS)}.${personal ? ` Or share your own link, ${a(o.referralUrl, o.referralUrl.replace(/^https?:\/\//, ""))}: 3 referrals unlocks the deal database, 10 the quarterly multiples report. ${next ? `You have ${o.referralCount} of ${next}.` : `You have ${o.referralCount}.`}` : ""}</div>`;
  const tips = (c.weekend_reads ?? []).length ? "" : `<div class="k" style="margin-top:10px;font-size:14px;line-height:1.55;color:${INK};"><b>Closed a deal?</b> Sponsors, bankers and lenders: send us your closing and it runs in the ledger. No release needed. Reply to this email${o.tipEmail ? `, write to ${a(`mailto:${o.tipEmail}`, o.tipEmail)}` : ""} or use ${a(`${site}/tip?kind=closing`, `${shown}/tip`)}.</div>`;
  const line = c.closing_line ? `<div class="k" style="font-family:${SERIF};font-size:15px;line-height:1.6;color:${INK};margin-bottom:14px;">${e(c.closing_line)}</div>` : "";
  return `
<tr><td style="padding:24px 20px 22px 20px;font-family:${SANS};">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation"><tr><td class="rk" style="border-top:2px solid ${INK};padding-top:14px;font-family:${SANS};">${line}${forward}${tips}</td></tr></table>
</td></tr>`;
}

// ---- whole issue -------------------------------------------------------------

export function renderIssueEmail(c: NewsletterContentV2, o: IssueEmailOptions): string {
  let html = "";
  for (tight = 0; tight <= 3; tight++) {
    html = build(c, o);
    if (html.length <= LIMIT) break;
  }
  tight = 0;
  // The editor's draft keeps plain links; a subscriber's copy marks links to our own site.
  return o.editorView ? html : tagSiteLinks(html, o.siteUrl, `issue-${o.issueNumber}`);
}

function build(c: NewsletterContentV2, o: IssueEmailOptions): string {
  const dateStr = o.issueDate.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" });
  const preheader = o.preheader ?? "";
  const greeting = o.firstName ? `Morning, ${e(o.firstName)}.` : "";
  const weekly = c.edition === "weekly";

  const sections = [
    rundownBlock(c),
    lede(c, greeting, o.siteUrl),
    partnerUnits(c, o, "presenting"),
    // Scoops run inside Deals, ranked with the rest. The full ledger lives on the web issue page.
    deals(c, weekly, o.webUrl, o.editorView, o.siteUrl),
    partnerUnits(c, o, "mid"),
    // Fewer headings: the small sections share one. A part alone keeps its own name.
    grouped("Funds and people", [funds(c.fund_tracker, o.editorView, o.siteUrl), people(c.people_moves)]),
    scoreboard(c.scoreboard, weekly),
    grouped("Elsewhere", [
      editorItems("On the Market", "processes we're hearing about", c.on_the_market),
      stories("Headlines", "Why it matters", c.top_headlines, o.editorView),
      stories("Macro & Credit", "For the LMM", c.market_pulse),
      overheard(c.overheard),
      editorItems("Jobs", "open seats in the LMM", c.jobs),
    ]),
    weekendReads(c),
    theRead(c),
    pollBlock(c, o),
    classifieds(c, o),
    closingBlock(c, o),
  ].filter(Boolean).join("\n");

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${e(o.subject)}</title>
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  body { margin:0; padding:0; background:${PAGE}; -webkit-text-size-adjust:100%; }
  table { border-collapse:collapse; }
  img { border:0; line-height:100%; }
  a { color:${INK}; }
  @media only screen and (max-width: 620px) {
    .wrap { width:100% !important; }
    .out { padding:0 !important; }
  }
  @media (prefers-color-scheme: dark) {
    body, .pg { background:#0e1014 !important; }
    .card { background:#16181d !important; border-color:#4b5563 !important; }
    .k, .k a, a.k { color:#f3f4f6 !important; }
    .b { color:#d1d5db !important; }
    .m, .m a, a.m { color:#9ca3af !important; }
    .l { border-color:#343a46 !important; }
    .rk { border-color:#9ca3af !important; }
    .s { background:#1d2027 !important; }
    .up { color:#4ade80 !important; }
    .dn { color:#f87171 !important; }
  }
</style>
</head>
<body class="pg" style="margin:0;padding:0;background-color:${PAGE};font-family:${SANS};">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:${PAGE};">${e(preheader)}${"&nbsp;&zwnj;".repeat(60)}</div>
<table class="pg" width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:${PAGE};"><tr><td class="out" align="center" style="padding:16px 6px;">
<table class="wrap card" width="600" cellpadding="0" cellspacing="0" role="presentation" style="width:600px;max-width:600px;background-color:#ffffff;border:2px solid ${INK};">

<tr><td style="padding:18px 20px 14px 20px;font-family:${SANS};">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation"><tr>
<td valign="bottom"><h1 class="k" style="font-family:${SERIF};font-size:27px;line-height:1.1;font-weight:700;color:${INK};margin:0;">The GP Pulse</h1>${weekly ? `<div style="margin-top:5px;">${label("Week in Review", 10, MUTED, "m")}</div>` : ""}</td>
<td class="m" valign="bottom" align="right" style="font-family:${SANS};font-size:12px;line-height:1.5;color:${MUTED};">${e(dateStr)}<br>No. ${o.issueNumber} &middot; <a href="${e(o.webUrl)}" class="m" style="color:${MUTED};text-decoration:underline;">Read online</a></td>
</tr></table>
</td></tr>
${indexStrip(c.market_data)}
${sections}

<tr><td class="s rk" style="padding:16px 20px;border-top:2px solid ${INK};background-color:${SOFT};">
<p class="m" style="font-family:${SANS};font-size:11px;line-height:1.7;color:${MUTED};margin:0;text-align:center;">
You're receiving this because you subscribed to The GP Pulse. Want a note the evening a deal in your sector prints? Turn on <a href="${e(o.preferencesUrl)}" class="m" style="color:${MUTED};text-decoration:underline;">deal alerts</a>.<br>
<a href="${e(o.webUrl)}" class="k" style="color:${INK};text-decoration:underline;">Read online</a> |
<a href="${e(o.preferencesUrl)}" class="k" style="color:${INK};text-decoration:underline;">Manage Preferences</a> |
<a href="${e(o.unsubscribeUrl)}" class="k" style="color:${INK};text-decoration:underline;">Unsubscribe</a>
</p>
<p class="m" style="font-family:${SANS};font-size:10px;line-height:1.6;color:${MUTED};margin:10px 0 0 0;text-align:center;">${e(o.postalAddress)}<br>&copy; ${o.issueDate.getFullYear()} The GP Pulse. All rights reserved.</p>
</td></tr>

</table>
${o.trackingPixel ?? ""}
</td></tr></table>
</body>
</html>`;
}

// ---- welcome -----------------------------------------------------------------

export interface WelcomeOptions {
  siteUrl: string;
  firstName: string | null;
  referralUrl: string;
  latestIssueUrl: string | null;
  unsubscribeUrl: string;
  preferencesUrl: string;
  postalAddress: string;
  editorName: string;
  editorTitle: string;
}

export function renderWelcomeEmail(o: WelcomeOptions): string {
  const p = (t: string) => `<p style="font-family:${SERIF};font-size:16px;line-height:1.6;color:${INK};margin:0 0 14px 0;">${t}</p>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Welcome to The GP Pulse</title></head>
<body style="margin:0;padding:0;background:#e9e9e6;">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#e9e9e6;"><tr><td align="center" style="padding:18px 8px;">
<table width="600" cellpadding="0" cellspacing="0" role="presentation" style="width:600px;max-width:600px;background:#fff;border:2px solid ${INK};">
  <tr><td style="padding:18px 28px;border-bottom:2px solid ${INK};font-family:${SANS};font-size:22px;font-weight:800;letter-spacing:-0.02em;">THE GP PULSE</td></tr>
  <tr><td style="padding:26px 28px 8px 28px;">
    ${p(`${o.firstName ? `${escapeHtml(o.firstName)}, welcome` : "Welcome"} aboard. Quick orientation so you know what's coming and why.`)}
    ${p(`Every weekday before the market opens you'll get one email: a short lede on the thing that matters most, the deals that printed in the $2–25M EBITDA range with the terms that were actually disclosed, which sub-$1B funds are in market, who moved where, and the credit and rate moves that change your leverage math. Ten minutes, no filler.`)}
    ${p(`Two things that make it better for everyone:`)}
    <table cellpadding="0" cellspacing="0" role="presentation" style="margin:0 0 14px 0;">
      <tr><td valign="top" style="font-family:${MONO};font-size:13px;color:${INK};padding:0 10px 8px 0;">01</td><td style="font-family:${SANS};font-size:14.5px;line-height:1.55;color:${INK};padding-bottom:8px;"><strong>Reply.</strong> Processes you're seeing, a multiple that surprised you, a hire we missed. Everything is off the record unless you say otherwise, and the best tips end up in "On the market" and "Overheard."</td></tr>
      <tr><td valign="top" style="font-family:${MONO};font-size:13px;color:${INK};padding:0 10px 0 0;">02</td><td style="font-family:${SANS};font-size:14.5px;line-height:1.55;color:${INK};"><strong>Share it.</strong> Three referrals unlocks the searchable deal database. Ten gets you the quarterly LMM multiples report. Your link:<br><a href="${escapeHtml(o.referralUrl)}" style="font-family:${MONO};font-size:12px;color:${INK};">${escapeHtml(o.referralUrl)}</a></td></tr>
    </table>
    ${o.latestIssueUrl ? p(`Want a taste now? <a href="${escapeHtml(o.latestIssueUrl)}" style="color:${INK};font-weight:700;">Read the latest issue.</a>`) : ""}
    ${p(`<strong>One favor, and it takes ten seconds:</strong> hit reply and tell us what you cover (sector, check size, or just your firm). A reply tells your mail system this is a letter you asked for, which is what keeps tomorrow's issue out of junk. It also tells us what to dig for.`)}
    ${p(`If this landed in junk or Promotions, move it to your inbox and add this address to your contacts. See you tomorrow morning.`)}
    <p style="font-family:${SANS};font-size:13px;color:${MUTED};margin:0;">— The GP Pulse</p>
  </td></tr>
  <tr><td style="padding:18px 28px 22px 28px;"><table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="border-top:2px solid ${INK};"><tr><td style="padding-top:12px;font-family:${SANS};font-size:11.5px;line-height:1.7;color:${MUTED};">
    <a href="${escapeHtml(o.preferencesUrl)}" style="color:${MUTED};">Preferences</a> &nbsp;·&nbsp; <a href="${escapeHtml(o.unsubscribeUrl)}" style="color:${MUTED};">Unsubscribe</a><br>${escapeHtml(o.postalAddress)}
  </td></tr></table></td></tr>
</table></td></tr></table></body></html>`;
}
