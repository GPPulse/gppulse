// Paid placements ("partners"; the letter uses "sponsor" for PE firms). Pure rules, no I/O.
//
// A unit is always labelled, never written in the letter's voice by the generator, and never
// placed inside a reported section. The reporting has no idea who is advertising.

export type Placement = "presenting" | "mid" | "classified";

export interface Booking {
  id: string;
  advertiser: string;
  placement: Placement;
  headline: string | null;
  body: string;
  cta_text: string | null;
  cta_url: string;
  logo_url: string | null;
  starts_on: string; // YYYY-MM-DD
  ends_on: string;
  status: string;
  created_at?: string;
}

/** What is stored on the issue (content.partners) and rendered. No price, notes or dates. */
export interface PartnerUnit {
  id: string;
  advertiser: string;
  placement: Placement;
  headline: string | null;
  body: string;
  cta_text: string | null;
  cta_url: string;
  logo_url: string | null;
}

export const MAX_PER_ISSUE: Record<Placement, number> = { presenting: 1, mid: 1, classified: 3 };

const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T12:00:00Z`) / 86400000);

/**
 * The units that run in the issue read on `day` (YYYY-MM-DD). Only live bookings whose dates
 * cover the day. Where more are booked than a placement holds, they take turns by day, in
 * booking order, so two partners sharing a week each get alternate mornings.
 */
export function unitsFor(bookings: Booking[], day: string): PartnerUnit[] {
  const live = bookings
    .filter((b) => b.status === "live" && b.starts_on <= day && b.ends_on >= day && /^https:\/\//i.test(b.cta_url) && b.body?.trim())
    .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id));
  const out: PartnerUnit[] = [];
  for (const placement of ["presenting", "mid", "classified"] as Placement[]) {
    const pool = live.filter((b) => b.placement === placement);
    const n = Math.min(MAX_PER_ISSUE[placement], pool.length);
    const start = pool.length ? dayNumber(day) % pool.length : 0;
    for (let i = 0; i < n; i++) {
      const b = pool[(start + i) % pool.length];
      out.push({ id: b.id, advertiser: b.advertiser.trim(), placement, headline: b.headline?.trim() || null, body: b.body.trim(), cta_text: b.cta_text?.trim() || null, cta_url: b.cta_url, logo_url: b.logo_url || null });
    }
  }
  return out;
}

/** A partner link goes through /go/<id> so the click can be counted. No reader is identified. */
export function partnerLink(siteUrl: string, unit: Pick<PartnerUnit, "id">, newsletterId?: string | null, source: "email" | "web" = "email"): string {
  const q = [newsletterId ? `n=${encodeURIComponent(newsletterId)}` : "", source === "web" ? "s=web" : ""].filter(Boolean).join("&");
  return `${siteUrl.replace(/\/$/, "")}/go/${unit.id}${q ? `?${q}` : ""}`;
}

/** The destination, with our tags added unless the partner set their own. */
export function withUtm(url: string, issueNumber?: number | null): string {
  try {
    const u = new URL(url);
    if (!u.searchParams.has("utm_source")) {
      u.searchParams.set("utm_source", "thegppulse");
      u.searchParams.set("utm_medium", "newsletter");
      if (issueNumber) u.searchParams.set("utm_campaign", `issue-${issueNumber}`);
    }
    return u.toString();
  } catch { return url; }
}

export const PLACEMENT_LABEL: Record<Placement, string> = { presenting: "Presented by", mid: "Partner", classified: "Classifieds" };
