// Non-secret newsletter settings. Env vars (pushed from GitHub repo secrets) override these
// defaults when set; an unset or empty env var falls back to the value here.
// API keys and tokens never belong in this file.

const env = (k: string): string | undefined => {
  const v = Deno.env.get(k);
  return v && v.trim() ? v.trim() : undefined;
};

export const CONFIG = {
  siteUrl: (env("SITE_URL") ?? "https://thegppulse.com").replace(/\/$/, ""),
  from: env("NEWSLETTER_FROM") ?? "The GP Pulse <pulse@mail.thegppulse.com>",
  replyTo: env("NEWSLETTER_REPLY_TO") ?? "john@thegppulse.com",
  // CAN-SPAM requires a valid physical postal address. Set NEWSLETTER_POSTAL_ADDRESS to a street
  // address, PO box or registered-agent address before sending to anyone outside the desk.
  postalAddress: env("NEWSLETTER_POSTAL_ADDRESS") ?? "The GP Pulse · thegppulse.com",
  // The letter is unsigned: these are fixed and no longer read from the environment.
  editorName: "The GP Pulse",
  editorTitle: "",
  // Deals at or above this disclosed enterprise value are outside the letter's scope.
  maxEvMillions: Number(env("LMM_MAX_EV_MILLIONS") ?? 500) || 500,
};
