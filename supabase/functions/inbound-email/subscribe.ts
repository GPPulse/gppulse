// Subscribe by email: mail to subscribe@in.thegppulse.com puts the sender on the list. It is for
// readers whose firm's web filter blocks the site. Deno-free, so vitest covers it.

import { deskAction } from "./desk.ts";

export type SubscribeAction = "subscribe" | "unsubscribe" | "review" | "drop";
type Headers = Record<string, unknown>;

// A repeated header arrives as an array, newest first; the first is the one our own mail host added.
const header = (h: Headers, name: string): string => {
  const v = Object.entries(h).find(([k]) => k.toLowerCase() === name)?.[1];
  return String((Array.isArray(v) ? v[0] : v) ?? "").toLowerCase();
};

const aligned = (a: string, b: string) => Boolean(a && b) && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));

/** True when the receiving host proved the From address: DMARC passed, or SPF/DKIM passed for that same domain. */
export function senderProven(from: string, headers: Headers): boolean {
  const domain = from.toLowerCase().split("@")[1] ?? "";
  const results = header(headers, "authentication-results");
  if (!domain || !results) return false;
  const dmarc = results.match(/\bdmarc=(\w+)[^;]*/);
  if (dmarc?.[1] === "fail") return false;
  if (dmarc?.[1] === "pass") return dmarc[0].match(/header\.from=([^\s;]+)/)?.[1] === domain;
  for (const part of results.split(";")) {
    const dkim = /\bdkim=pass\b/.test(part) ? part.match(/header\.d=([^\s;]+)/)?.[1] : null;
    const spf = /\bspf=pass\b/.test(part) ? part.match(/smtp\.mailfrom=(?:[^\s;@]*@)?([^\s;]+)/)?.[1] : null;
    if (aligned(dkim ?? "", domain) || aligned(spf ?? "", domain)) return true;
  }
  return false;
}

/** What to do with one message. "review" goes to the editor: it may be a person, but we cannot be sure. */
export function subscribeAction(m: { from: string; subject: string; text: string; headers: Headers }): SubscribeAction {
  const desk = deskAction(m);
  if (desk !== "forward") return desk;
  // Newsletters and sales blasts that found the address are not people asking to join.
  if (header(m.headers, "list-unsubscribe") || header(m.headers, "list-id")) return "drop";
  const subject = m.subject.trim() === "(no subject)" ? "" : m.subject.trim();
  const text = m.text.trim();
  const opening = text.slice(0, 300);
  const LEAVE = /\bunsubscribe\b|\b(remove|take) me\b|\bstop (sending|emailing)\b/i;
  const ASK = /\bsubscri(be|ption)\b|\bsign(ing)? (me )?up\b|\badd me\b|\bjoin\b|\bnewsletter\b/i;
  // The subject decides when it is clear, so a footer that says "unsubscribe" cannot undo a request.
  if (LEAVE.test(subject) || (!ASK.test(subject) && LEAVE.test(opening))) return "unsubscribe";
  const asks = ASK.test(subject) || ASK.test(opening);
  if (!asks && subject && text) return "review";
  return senderProven(m.from, m.headers) ? "subscribe" : "review";
}

/** First name from a From header's display name, or null when it is not plainly a person's. */
export function firstNameOf(display: string): string | null {
  const d = display.replace(/["']/g, "").replace(/\([^)]*\)/g, "").trim();
  const words = (d.includes(",") ? d.split(",")[1] : d).trim().split(/\s+/);
  if (!d.includes(",") && words.length < 2) return null;
  return /^\p{Lu}[\p{L}-]{1,20}$/u.test(words[0]) && !/^(the|mr|mrs|ms|dr)$/i.test(words[0]) ? words[0] : null;
}
