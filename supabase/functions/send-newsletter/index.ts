import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getStaff, isInternalCall, unauthorized } from "../_shared/auth.ts";
import { normalizeContent } from "../_shared/content.ts";
import { renderIssueEmail } from "../_shared/email.ts";
import { CONFIG } from "../_shared/config.ts";
import { pingIndexNow } from "../_shared/indexnow.ts";
import { type Booking, unitsFor } from "../_shared/partners.ts";
import { applyRamp, rampCap } from "../_shared/ramp.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-pipeline-secret",
};

const BATCH = 100;           // Resend batch endpoint max
const CONCURRENT_BATCHES = 2;

interface Subscriber {
  id: string; email: string; first_name: string | null; referral_code: string | null; unsubscribe_token: string | null;
}

function config() {
  const siteUrl = (CONFIG.siteUrl);
  const from = CONFIG.from;
  if (from.includes("resend.dev")) console.warn("NEWSLETTER_FROM is not set — sending from resend.dev will land in spam. Verify a domain in Resend and set NEWSLETTER_FROM.");
  return {
    siteUrl, from,
    replyTo: CONFIG.replyTo,
    postalAddress: CONFIG.postalAddress,
    editorName: CONFIG.editorName,
    editorTitle: CONFIG.editorTitle,
    autoSend: (Deno.env.get("AUTO_SEND") ?? "false").toLowerCase() === "true",
  };
}

async function resendBatch(apiKey: string, emails: unknown[]): Promise<{ id: string }[]> {
  const r = await fetch("https://api.resend.com/emails/batch", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify(emails),
  });
  if (!r.ok) throw new Error(`Resend batch ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const d = await r.json();
  return d.data ?? [];
}

async function resendOne(apiKey: string, email: unknown): Promise<{ id: string }> {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify(email),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
}

serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey) throw new Error("RESEND_API_KEY not configured");
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const cfg = config();

    const internal = isInternalCall(req);
    const staff = internal ? null : await getStaff(req, supabase);
    if (!internal && !staff) return unauthorized(corsHeaders);

    const body = await req.json().catch(() => ({}));
    const { newsletter_id, test_email, force } = body as { newsletter_id?: string; test_email?: string; force?: boolean };
    if (!newsletter_id) throw new Error("newsletter_id is required");

    const { data: nl, error: nlErr } = await supabase.from("newsletters").select("*").eq("id", newsletter_id).single();
    if (nlErr || !nl) throw new Error(`Newsletter not found: ${nlErr?.message}`);

    const content = normalizeContent(nl.content);
    // Paid placements booked for this morning (Central date). Read at send time, so the generator
    // never sees them. A failure here never stops the letter: it goes out without the unit.
    const adDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date());
    let partnersSet = false;
    if (nl.status !== "sent" && nl.status !== "sending") {
      try {
        const { data: bookings, error: adErr } = await supabase.from("ad_bookings").select("*").eq("status", "live").lte("starts_on", adDay).gte("ends_on", adDay);
        if (adErr) throw new Error(adErr.message);
        content.partners = unitsFor((bookings ?? []) as Booking[], adDay);
        partnersSet = true;
      } catch (e) { console.warn("partners: not loaded, sending without", String(e)); }
    }
    const issueDate = nl.sent_at ? new Date(nl.sent_at) : new Date();
    const webUrl = `${cfg.siteUrl}/archive/${nl.slug ?? nl.id}`;

    const render = (s: Subscriber, referralCount: number, editorView = false) =>
      renderIssueEmail(content, {
        siteUrl: cfg.siteUrl, issueNumber: nl.issue_number, issueDate, subject: nl.subject, preheader: nl.preheader,
        webUrl,
        unsubscribeUrl: `${cfg.siteUrl}/unsubscribe?token=${s.unsubscribe_token ?? ""}`,
        preferencesUrl: `${cfg.siteUrl}/preferences?token=${s.unsubscribe_token ?? ""}`,
        referralUrl: `${cfg.siteUrl}/?ref=${s.referral_code ?? ""}`,
        referralCount, firstName: s.first_name, newsletterId: nl.id,
        postalAddress: cfg.postalAddress, editorName: cfg.editorName, editorTitle: cfg.editorTitle, editorView,
      });

    const unsubHeaders = (s: Subscriber) => ({
      "List-Unsubscribe": `<${cfg.siteUrl}/unsubscribe?token=${s.unsubscribe_token ?? ""}>, <mailto:${(cfg.replyTo ?? "unsubscribe@example.com")}?subject=unsubscribe>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });

    // ---- test send -------------------------------------------------------
    if (test_email) {
      const { data: sub } = await supabase.from("subscribers").select("id, email, first_name, referral_code, unsubscribe_token").eq("email", test_email.toLowerCase()).maybeSingle();
      const s: Subscriber = sub ?? { id: "test", email: test_email, first_name: "Test", referral_code: "preview", unsubscribe_token: "preview" };
      // The editor's draft carries the source of each item; the subscriber send never does.
      const html = render(s, 0, true);
      const result = await resendOne(resendKey, {
        from: cfg.from, to: [test_email], reply_to: cfg.replyTo, subject: `[TEST] ${nl.subject}`, html,
        headers: unsubHeaders(s), tags: [{ name: "kind", value: "test" }],
      });
      return new Response(JSON.stringify({ message: `Test sent to ${test_email}`, email_id: result.id }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // ---- gating ----------------------------------------------------------
    if (nl.status === "sent" || nl.status === "sending") {
      return new Response(JSON.stringify({ message: `Issue #${nl.issue_number} is already ${nl.status}`, skipped: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    const approved = nl.status === "approved" || nl.status === "scheduled";
    // An issue that failed its own check never goes out unattended, even with AUTO_SEND on.
    const flags = ((nl.content as { quality_flags?: string[] } | null)?.quality_flags ?? []).filter(Boolean);
    if (!approved && !force && flags.length) {
      return new Response(JSON.stringify({ message: `Issue #${nl.issue_number} is held for the editor: ${flags.join(" ")} Approve it in the Editor's Desk to send.`, skipped: true, held: true }), {
        status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!approved && !force && !(internal && cfg.autoSend)) {
      return new Response(JSON.stringify({ message: `Issue #${nl.issue_number} is a draft. Approve it in the Editor's Desk first (or set AUTO_SEND=true for unattended sends).`, skipped: true }), {
        status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Claim the send so a concurrent cron/manual call can't double-send.
    const { data: claimed } = await supabase.from("newsletters").update({ status: "sending" }).eq("id", nl.id).in("status", ["draft", "approved", "scheduled"]).select("id");
    if (!claimed?.length) {
      return new Response(JSON.stringify({ message: "Another send is already in progress", skipped: true }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // ---- recipients -------------------------------------------------------
    // Paged: the API returns at most 1,000 rows a call, and a short list must never pass for the whole one.
    const subs: Subscriber[] = [];
    for (let from = 0; ; from += 1000) {
      const { data: page, error: subErr } = await supabase.from("subscribers").select("id, email, first_name, referral_code, unsubscribe_token")
        .eq("status", "active").order("subscribed_at", { ascending: true, nullsFirst: true }).order("id", { ascending: true }).range(from, from + 999);
      if (subErr) { await supabase.from("newsletters").update({ status: nl.status }).eq("id", nl.id); throw new Error(subErr.message); }
      subs.push(...((page ?? []) as Subscriber[]));
      if (!page || page.length < 1000) break;
    }
    const { data: refs } = await supabase.from("referrals").select("referrer_id");
    const refCounts = new Map<string, number>();
    for (const r of refs ?? []) refCounts.set(r.referrer_id, (refCounts.get(r.referrer_id) ?? 0) + 1);

    // Send ramp (see _shared/ramp.ts): volume may grow 1.5x on the largest send of the last two
    // weeks. Longest-subscribed readers first; the rest get the next issue. `force` skips it.
    const since = new Date(Date.now() - 14 * 86400_000).toISOString();
    const { data: recentSends } = await supabase.from("newsletters").select("recipient_count").eq("status", "sent").gte("sent_at", since);
    const recentMax = Math.max(0, ...(recentSends ?? []).map((r: { recipient_count: number | null }) => r.recipient_count ?? 0));
    const cap = rampCap(recentMax, CONFIG.sendFloor);
    const everyone = subs;
    const { send: recipients, deferred } = force ? { send: everyone, deferred: [] as Subscriber[] } : applyRamp(everyone, cap);
    if (deferred.length) console.warn(`send ramp: ${everyone.length} active readers, cap ${cap}; ${deferred.length} newest held to the next issue`);
    if (!recipients.length) {
      await supabase.from("newsletters").update({ status: nl.status }).eq("id", nl.id);
      return new Response(JSON.stringify({ message: "No active subscribers", sent: 0 }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Archive copy (no personal links)
    const archiveHtml = render({ id: "", email: "", first_name: null, referral_code: "", unsubscribe_token: "" }, 0);
    await supabase.from("newsletters").update({ html_content: archiveHtml }).eq("id", nl.id);
    // Record which placements ran, so the archive page shows them and the partner report can count them.
    if (partnersSet && (content.partners?.length || (nl.content as { partners?: unknown[] } | null)?.partners?.length)) {
      await supabase.from("newsletters").update({ content: { ...(nl.content as Record<string, unknown>), partners: content.partners } }).eq("id", nl.id);
    }

    // ---- send -------------------------------------------------------------
    let sent = 0, failed = 0;
    const errors: string[] = [];
    const batches: Subscriber[][] = [];
    for (let i = 0; i < recipients.length; i += BATCH) batches.push(recipients.slice(i, i + BATCH));

    for (let i = 0; i < batches.length; i += CONCURRENT_BATCHES) {
      const group = batches.slice(i, i + CONCURRENT_BATCHES);
      await Promise.all(group.map(async (batch) => {
        const payload = batch.map((s) => ({
          from: cfg.from, to: [s.email], reply_to: cfg.replyTo, subject: nl.subject,
          html: render(s, refCounts.get(s.id) ?? 0), headers: unsubHeaders(s),
        }));
        try {
          const ids = await resendBatch(resendKey, payload);
          sent += batch.length;
          // Map Resend ids back to subscribers so webhook events can be attributed.
          const rows = batch.map((s, idx) => ({ resend_email_id: ids[idx]?.id ?? null, event_type: "sent", email: s.email, newsletter_id: nl.id, subscriber_id: s.id }));
          await supabase.from("email_events").insert(rows);
        } catch (e) {
          failed += batch.length;
          errors.push(String(e));
        }
      }));
      if (i + CONCURRENT_BATCHES < batches.length) await new Promise((r) => setTimeout(r, 600));
    }

    await supabase.from("newsletters").update({
      status: "sent", sent_at: new Date().toISOString(), recipient_count: sent,
      send_log: { sent, failed, deferred: deferred.length, ramp_cap: cap, errors: errors.slice(0, 10), by: staff?.email ?? "pipeline", at: new Date().toISOString() },
    }).eq("id", nl.id);

    // The issue is now public at /archive/<slug>. Tell the search engines; best effort, never blocks the send.
    const indexnow = await pingIndexNow([`/archive/${nl.slug ?? nl.id}`, "/", "/archive", "/deals", "/sponsors", "/comps", "/funds", "/people-moves"]);
    console.log("indexnow", indexnow);

    return new Response(JSON.stringify({ message: `Issue #${nl.issue_number} sent to ${sent} subscribers${failed ? ` (${failed} failed)` : ""}${deferred.length ? ` (${deferred.length} newest held by the send ramp, cap ${cap})` : ""}`, sent, failed, deferred: deferred.length, errors: errors.slice(0, 5) }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("send-newsletter", error);
    return new Response(JSON.stringify({ error: String(error) }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
