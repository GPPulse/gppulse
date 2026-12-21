// No repeats across issues. A deal that any issue sent in the last REPEAT_DAYS days carried,
// in Deals or below the radar, does not run again. Friday used to reprint the week from the
// tracker, which put 65 of No. 33's 96 deal items in front of readers a second time.

import { coKey, sameCompany } from "./tracker.ts";

export const REPEAT_DAYS = 45;

interface SentContent {
  deal_tracker?: { target?: string | null }[] | null;
  below_radar?: { headline?: string | null }[] | null;
}

export interface PriorRun { targets: string[]; headlines: string[] }

/** Every target and radar headline in the issues already sent. */
export function priorRun(issues: { content: SentContent | null }[] | null | undefined): PriorRun {
  const targets: string[] = [], headlines: string[] = [];
  for (const i of issues ?? []) {
    for (const d of i?.content?.deal_tracker ?? []) if (d?.target) targets.push(d.target);
    for (const r of i?.content?.below_radar ?? []) if (r?.headline) headlines.push(r.headline);
  }
  return { targets, headlines };
}

/** The target's name as it would sit inside a headline: "acme dry ice and ice". */
const inText = (name: string) => coKey(name.replace(/\s*\(.*?\)/g, ""));

/** True when an earlier issue carried this company, as a deal or inside a radar headline. */
export function ranBefore(target: string | null | undefined, prior: PriorRun): boolean {
  const t = (target ?? "").trim();
  if (!t) return false;
  if (prior.targets.some((p) => sameCompany(p, t))) return true;
  const k = inText(t);
  // Short names ("Ace", "Vix") turn up inside unrelated headlines; only a distinctive one counts.
  return k.replace(/\s/g, "").length >= 5 && prior.headlines.some((h) => ` ${coKey(h)} `.includes(` ${k} `));
}

/** A radar item repeats when its headline was printed before or names a company already carried. */
export function radarRanBefore(headline: string | null | undefined, prior: PriorRun): boolean {
  const h = coKey(headline);
  if (!h) return false;
  if (prior.headlines.some((p) => coKey(p) === h)) return true;
  return prior.targets.some((t) => {
    const k = inText(t);
    return k.replace(/\s/g, "").length >= 5 && ` ${h} `.includes(` ${k} `);
  });
}
