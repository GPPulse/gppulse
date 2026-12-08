// Non-secret newsletter settings. Env vars (pushed from GitHub repo secrets) override these
// defaults when set; an unset or empty env var falls back to the value here.
// API keys and tokens never belong in this file.

const env = (k: string): string | undefined => {
  const v = Deno.env.get(k);
  return v && v.trim() ? v.trim() : undefined;
};

const HOME = "https://thegppulse.com";
// A SITE_URL left on a shared hosting address (the Vercel preview name) put vercel.app links in
// every issue, which spam filters penalise. Such a value is ignored: links go to the real domain.
const siteUrl = (() => {
  const v = (env("SITE_URL") ?? HOME).replace(/\/$/, "");
  return /^https:\/\/[^/]+$/.test(v) && !/\.(vercel|netlify|lovable)\.app$|\.pages\.dev$|lovableproject\.com$/i.test(v) ? v : HOME;
})();

// The address readers reply to. It must be able to receive mail: in.thegppulse.com is the
// receiving domain (verified in Resend), and inbound-email passes mail for this address on to
// the editor. Switch NEWSLETTER_REPLY_TO to john@thegppulse.com once the root domain's mail
// records are in place.
const replyTo = env("NEWSLETTER_REPLY_TO") ?? "john@in.thegppulse.com";

export const CONFIG = {
  siteUrl,
  from: env("NEWSLETTER_FROM") ?? "The GP Pulse <pulse@mail.thegppulse.com>",
  replyTo,
  // Where the desk's own mail goes (draft previews, held-issue alerts, readers' replies passed
  // on by inbound-email). Set EDITOR_INBOX as a function secret; it is never written in the repo.
  editorInbox: env("EDITOR_INBOX") ?? replyTo,
  // Send ramp for a young sending domain: an issue goes to at most this many readers, or to
  // 1.5x the largest send of the last two weeks, whichever is higher. See _shared/ramp.ts.
  sendFloor: Number(env("SEND_RAMP_FLOOR") ?? 200) || 200,
  // CAN-SPAM requires a valid physical postal address. Set NEWSLETTER_POSTAL_ADDRESS to a street
  // address, PO box or registered-agent address before sending to anyone outside the desk.
  postalAddress: env("NEWSLETTER_POSTAL_ADDRESS") ?? "The GP Pulse · thegppulse.com",
  // The letter is unsigned: these are fixed and no longer read from the environment.
  editorName: "The GP Pulse",
  editorTitle: "",
  // Deals at or above this disclosed enterprise value are outside the letter's scope.
  maxEvMillions: Number(env("LMM_MAX_EV_MILLIONS") ?? 500) || 500,
};
