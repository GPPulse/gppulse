// Where the desk's own mail goes: draft previews, held-issue alerts, the LinkedIn draft and
// readers' replies passed on by inbound-email. EDITOR_INBOX (a function secret) decides; when it
// is not set, the address the admin signs in to the Editor's Desk with is used, so this mail
// always reaches a person. No address is written in the repo.

import { CONFIG } from "./config.ts";

let cached: string | null = null;
let admin: string | null | undefined;

/** The address the admin signs in to the Editor's Desk with, or null when it cannot be read. */
export async function adminAddress(): Promise<string | null> {
  if (admin !== undefined) return admin;
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  try {
    const headers = { apikey: key, authorization: `Bearer ${key}` };
    const r = await fetch(`${url}/rest/v1/user_roles?select=user_id&role=eq.admin&limit=1`, { headers });
    const id = r.ok ? ((await r.json()) as { user_id: string }[])[0]?.user_id : null;
    if (id) {
      const u = await fetch(`${url}/auth/v1/admin/users/${id}`, { headers });
      const email = u.ok ? String(((await u.json()) as { email?: string }).email ?? "").trim() : "";
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return (admin = email);
    }
  } catch (e) {
    console.error("admin address lookup failed", e);
    return null; // not cached, so the next call tries again
  }
  return (admin = null);
}

export async function editorInbox(): Promise<string> {
  if (cached) return cached;
  const set = (Deno.env.get("EDITOR_INBOX") ?? "").trim();
  if (set) return (cached = set);
  const a = await adminAddress();
  if (a) return (cached = a);
  return CONFIG.replyTo;
}
