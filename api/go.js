// /go/<booking id>: counts a click on a paid placement, then sends the reader on to the partner.
// The count carries the booking, the issue and whether it came from the email or the archive
// page. Nothing about the reader is stored: no address, no token, no IP.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Our tags on the destination, unless the partner set their own. */
export function withUtm(url, campaign) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return null;
    if (!u.searchParams.has("utm_source")) {
      u.searchParams.set("utm_source", "thegppulse");
      u.searchParams.set("utm_medium", "newsletter");
      if (campaign) u.searchParams.set("utm_campaign", campaign);
    }
    return u.toString();
  } catch { return null; }
}

export default async function handler(req, res) {
  const id = String(req.query?.id ?? "");
  const n = String(req.query?.n ?? "");
  const base = process.env.VITE_SUPABASE_URL, key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  const home = () => { res.statusCode = 302; res.setHeader("Location", "/advertise"); res.end(); };
  if (!UUID.test(id) || !base || !key) return home();
  try {
    const r = await fetch(`${base}/rest/v1/rpc/ad_click`, {
      method: "POST",
      headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ p_booking: id, p_newsletter: UUID.test(n) ? n : null, p_source: req.query?.s === "web" ? "web" : "email" }),
      signal: AbortSignal.timeout(4000),
    });
    const url = r.ok ? withUtm(await r.json(), "partner") : null;
    if (!url) return home();
    res.statusCode = 302; res.setHeader("Location", url); res.end();
  } catch { home(); }
}
