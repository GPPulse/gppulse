// Where a new subscriber came from. Every ad, post and bio link carries utm_source (and
// usually utm_campaign); this folds them into the signup's `source`, so the admin page can
// say which channel produced subscribers and what each one cost.
//
// Stored for the tab's life only (sessionStorage), so a reader who lands on an issue page from
// a LinkedIn post and signs up three pages later is still counted for LinkedIn.

const KEY = "gpp_campaign";
const clean = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);

/** "linkedin:lmm-deals" from "?utm_source=linkedin&utm_campaign=lmm-deals"; "" when untagged. */
export function campaignTag(search: string): string {
  const q = new URLSearchParams(search);
  const src = clean(q.get("utm_source"));
  if (!src) return "";
  const camp = clean(q.get("utm_campaign"));
  return camp ? `${src}:${camp}` : src;
}

/** The form's own name plus the campaign, inside the 60 characters the server keeps. */
export function sourceWithCampaign(source: string, tag: string): string {
  return (tag ? `${source.slice(0, 16)}|${tag}` : source).slice(0, 60);
}

/** The channel of a stored source: "hero|linkedin:lmm-deals" → "linkedin"; "hero" → "direct / untagged". */
export function channelOf(source: string | null | undefined): string {
  const tag = (source ?? "").split("|")[1];
  if (tag) return tag.split(":")[0];
  if (["tip", "import", "admin"].includes(source ?? "")) return source as string;
  return "direct / untagged";
}

/** Read the campaign for this visit: the address first, then what an earlier page saved. */
export function currentCampaign(): string {
  if (typeof window === "undefined") return "";
  const tag = campaignTag(window.location.search);
  try {
    if (tag) { window.sessionStorage.setItem(KEY, tag); return tag; }
    return window.sessionStorage.getItem(KEY) ?? "";
  } catch { return tag; }
}
