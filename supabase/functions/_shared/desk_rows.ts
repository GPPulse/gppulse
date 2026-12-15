// Tracker rows that never came through the article queue.
//
// The nightly build reads classified articles. A deal entered straight into the tracker (by the
// editor, or by a research pass that opened the announcement itself) has no article behind it,
// so the daily issue never printed it, and worse, an article about the same deal arriving later
// was dropped as "already in the tracker". These rows now join the day's deals, once, until an
// issue has carried them.
import type { DealRow } from "./content.ts";
import { coKey, sameCompany } from "./tracker.ts";

export interface TrackerDeal extends DealRow {
  id: string;
  article_id?: string | null;
  hidden?: boolean | null;
  duplicate_of?: string | null;
  announced_on?: string | null;
  created_at?: string | null;
}

/** How far back a hand-entered row may have been created, and announced, and still run. */
export const DESK_ROW_DAYS = 7;
export const DESK_ANNOUNCED_DAYS = 10;
/** Most a single daily issue takes; the edit desk runs the rest as briefs. */
export const DESK_ROW_MAX = 40;

const TYPES = new Set(["platform", "add-on", "exit", "recap", "growth", "carve-out", "secondary", "other"]);

/** Every company a sent issue named in its tracker, as keys, plus the radar's text to search in. */
export function printedIn(contents: unknown[]): { targets: Set<string>; radar: string } {
  const targets = new Set<string>();
  const radar: string[] = [];
  for (const c of contents) {
    const o = (c ?? {}) as { deal_tracker?: unknown; below_radar?: unknown };
    for (const d of Array.isArray(o.deal_tracker) ? o.deal_tracker : []) {
      const t = (d as { target?: unknown })?.target;
      if (typeof t === "string" && t.trim()) targets.add(coKey(t));
    }
    for (const r of Array.isArray(o.below_radar) ? o.below_radar : []) {
      const x = r as { headline?: unknown; body?: unknown };
      radar.push(`${typeof x?.headline === "string" ? x.headline : ""} ${typeof x?.body === "string" ? x.body : ""}`);
    }
  }
  return { targets, radar: radar.join("\n").toLowerCase() };
}

/**
 * The tracker rows to add to today's issue. `rows` are candidates from the table; `today` is what
 * the article queue already produced; `printed` comes from issues already sent.
 */
export function pickDeskDeals(
  rows: TrackerDeal[],
  printed: { targets: Set<string>; radar: string },
  today: Pick<DealRow, "target">[],
  now: Date = new Date(),
  max: number = DESK_ROW_MAX,
): DealRow[] {
  const createdFloor = now.getTime() - DESK_ROW_DAYS * 86400_000;
  const announcedFloor = new Date(now.getTime() - DESK_ANNOUNCED_DAYS * 86400_000).toISOString().slice(0, 10);
  const taken: string[] = today.map((d) => d.target);
  const out: (DealRow & { _announced: string })[] = [];
  for (const r of rows) {
    if (!r || r.article_id || r.hidden || r.duplicate_of) continue;
    const sponsor = (r.sponsor ?? "").trim(), target = (r.target ?? "").trim();
    if (!sponsor || !target || /^\(?unnamed\)?$/i.test(target) || coKey(sponsor) === coKey(target)) continue;
    if (!r.announced_on || r.announced_on < announcedFloor) continue;
    if (r.created_at && new Date(r.created_at).getTime() < createdFloor) continue;
    const key = coKey(target);
    if (!key || printed.targets.has(key)) continue;
    // A radar item names its company in a sentence; a short key could match by accident, so ask for five letters.
    if (key.length >= 5 && printed.radar.includes(target.toLowerCase())) continue;
    if (taken.some((t) => sameCompany(t, target))) continue;
    taken.push(target);
    out.push({
      sponsor, target,
      deal_type: (TYPES.has(r.deal_type) ? r.deal_type : "other") as DealRow["deal_type"],
      sector: r.sector ?? null,
      enterprise_value_millions: r.enterprise_value_millions ?? null,
      ebitda_millions: r.ebitda_millions ?? null,
      ev_ebitda_multiple: r.ev_ebitda_multiple ?? null,
      figures_disclosed: Boolean(r.figures_disclosed),
      summary: r.summary ?? null,
      source: r.source ?? "", source_url: r.source_url ?? null,
      editor_take: null, featured: false,
      platform: r.platform ?? null, advisors: r.advisors ?? null, lender: r.lender ?? null,
      seller_type: r.seller_type ?? null, hq_state: r.hq_state ?? null,
      found_via: r.found_via ?? "news", below_radar: Boolean(r.below_radar),
      _announced: r.announced_on,
    });
  }
  out.sort((a, b) => b._announced.localeCompare(a._announced));
  return out.slice(0, max).map(({ _announced: _a, ...d }) => d);
}
