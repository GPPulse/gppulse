import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getStaff, isInternalCall, unauthorized } from "../_shared/auth.ts";
import { CONFIG } from "../_shared/config.ts";
import { editorInbox } from "../_shared/inbox.ts";
import { inSendWindow, SEND_WINDOW } from "../_shared/issue-day.ts";
import { buildWindow, chicago, FRESH_HOURS, holdReason } from "../_shared/build.ts";

// Pipeline entry point. Two ways to drive it:
//
//   { mode: "step", step: "<name>", run_id: "<uuid>" }
//     Runs ONE step and appends its result to pipeline_runs[run_id]. This is what the
//     GitHub Action uses: each step is a short invocation, so no single call runs long
//     enough to hit the edge-function resource limit. process-content returns
//     `remaining` so the caller loops until the queue is empty.
//
//   { mode: "full" | "send" | "full-send" | "scrape" }
//     Legacy single-call orchestration for the admin "Run pipeline" button. Fine for
//     small queues; for a full nightly build prefer the step mode.
//
// Steps: discover-sources · scrape-rss · scrape-form-d · match-form-d · scrape-pe-sources · scrape-industry-news · scrape-people-moves ·
//        process-content · generate-newsletter · desk-report · desk-write · desk-stories · desk-edit · desk-headline ·
//        generate-gp-index · send-newsletter · send-deal-alerts ·
//        social-generate · social-post
//        build-status (read-only; never logged): tells a scheduled GitHub build whether to hold back

/** Auto-send never mails a draft older than this. The evening build to the morning send is about 13 hours. */
const MAX_DRAFT_AGE_HOURS = 20;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-pipeline-secret",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

interface Step { name: string; status: "running" | "success" | "error" | "skipped"; message?: string; startedAt?: string; completedAt?: string }
type CallResult = { ok: boolean; data: unknown; error?: string };

async function call(supabaseUrl: string, serviceKey: string, fn: string, body: Record<string, unknown> = {}): Promise<CallResult> {
  try {
    const r = await fetch(`${supabaseUrl}/functions/v1/${fn}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceKey}` },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, data, error: (data as { error?: string })?.error ?? `HTTP ${r.status}` };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, data: null, error: String(e) };
  }
}

serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey);
  if (!isInternalCall(req) && !(await getStaff(req, supabase))) return unauthorized(corsHeaders);

  const body = await req.json().catch(() => ({}));
  const mode: string = body?.mode ?? "full";
  const autoSend = (Deno.env.get("AUTO_SEND") ?? "false").toLowerCase() === "true";
  // A person started this: an editor signed in to the admin page, or a workflow run by hand.
  const byHand = Boolean(body?.late_ok) || !isInternalCall(req);

  /** Find the issue the morning send should go out with. */
  const findSendable = async () => {
    // An issue an editor approved can go out whatever its age.
    const { data: approved } = await supabase.from("newsletters").select("id, subject, issue_number, status, created_at").in("status", ["approved", "scheduled"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!autoSend) return approved;
    // Auto-send also takes a draft, but only a fresh one. On 2026-12-06 a build that ran as a
    // send mailed a two-day-old draft; an old draft is a missed build, not an issue to send.
    const since = new Date(Date.now() - MAX_DRAFT_AGE_HOURS * 3600_000).toISOString();
    const { data: draft } = await supabase.from("newsletters").select("id, subject, issue_number, status, created_at").eq("status", "draft").gte("created_at", since).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (approved && draft) return approved.created_at > draft.created_at ? approved : draft;
    return draft ?? approved;
  };

  /** Execute one named step. Returns the Step record plus any extra data for the caller. */
  const runStep = async (name: string): Promise<{ step: Step; extra?: Record<string, unknown> }> => {
    const step: Step = { name, status: "running", startedAt: new Date().toISOString() };
    const finish = (res: CallResult, extra?: Record<string, unknown>) => {
      step.status = res.ok ? "success" : "error";
      step.message = res.ok ? JSON.stringify(res.data).slice(0, 600) : res.error;
      step.completedAt = new Date().toISOString();
      console.log(`[pipeline] ${name}: ${step.status} ${step.message ?? ""}`);
      return { step, extra };
    };
    switch (name) {
      case "discover-sources": return finish(await call(supabaseUrl, serviceKey, "discover-sources", { limit: Number(body.limit ?? 25) }));
      case "scrape-rss": return finish(await call(supabaseUrl, serviceKey, "scrape-rss"));
      case "scrape-form-d": return finish(await call(supabaseUrl, serviceKey, "scrape-form-d"));
      case "reprocess-form-d": return finish(await call(supabaseUrl, serviceKey, "scrape-form-d", { reprocess: true }));
      // Filings stored before the matcher existed: re-read a batch and match it to watchlist sponsors.
      case "match-form-d": {
        const res = await call(supabaseUrl, serviceKey, "scrape-form-d", { rematch: true, limit: Number(body.limit) || 100 });
        // Until the owner applies the migration there is nothing to match against. That is a
        // skipped step, not a failed night.
        if (!res.ok && /migration \S+ has not been applied/.test(res.error ?? "")) { step.status = "skipped"; step.message = res.error; step.completedAt = new Date().toISOString(); return { step, extra: { done: true } }; }
        return finish(res);
      }
      case "scrape-pe-sources": return finish(await call(supabaseUrl, serviceKey, "scrape-pe-sources", { limit: 15 }));
      case "scrape-industry-news": return finish(await call(supabaseUrl, serviceKey, "scrape-industry-news"));
      case "scrape-people-moves": return finish(await call(supabaseUrl, serviceKey, "scrape-people-moves"));
      case "process-content": {
        // One batch per invocation; report how many are left so the caller can loop.
        const res = await call(supabaseUrl, serviceKey, "process-content", { limit: Number(body.limit ?? 8) });
        const { count } = await supabase.from("scraped_content").select("id", { count: "exact", head: true }).eq("processed", false);
        const d = (res.data ?? {}) as { processed?: number; articles_created?: number };
        return finish(res, { remaining: count ?? 0, processed: d.processed ?? 0, created: d.articles_created ?? 0 });
      }
      case "social-generate": return finish(await call(supabaseUrl, serviceKey, "social-x", { action: "generate" }));
      case "social-post": return finish(await call(supabaseUrl, serviceKey, "social-x", { action: "post", dry: Boolean(body.dry) }));
      case "generate-newsletter": return finish(await call(supabaseUrl, serviceKey, "generate-newsletter", { force: Boolean(body.force) }));
      // The writers' desk works on the draft generate-newsletter just built: five short stages, each its own call.
      case "desk-report": case "desk-write": case "desk-stories": case "desk-edit": case "desk-headline":
      {
        // A desk stage that fails is logged as skipped, never as an error: the draft stands as it
        // was, and a build with a draft is a good build whatever the desk managed.
        const res = await call(supabaseUrl, serviceKey, "edit-desk", { stage: name.slice(5), force: Boolean(body.force) });
        if (res.ok) return finish(res);
        step.status = "skipped"; step.message = `desk stage did not finish (${res.error ?? "no answer"}); the draft stands as it was`;
        step.completedAt = new Date().toISOString();
        console.log(`[pipeline] ${name}: ${step.message}`);
        return { step };
      }
      case "generate-weekend": {
        // Saturday's Weekend Reading. Reports whether an issue was built so the caller knows whether to send.
        const res = await call(supabaseUrl, serviceKey, "generate-weekend", { force: Boolean(body.force) });
        const d = (res.data ?? {}) as { newsletter_id?: string; skipped?: boolean };
        return finish(res, { newsletter_id: d.newsletter_id ?? null, skipped: Boolean(d.skipped) });
      }
      case "generate-gp-index": {
        const dow = new Date().getDay();
        if (dow !== 4 && dow !== 5 && !body.force) { step.status = "skipped"; step.message = "weekly — runs Thu/Fri"; step.completedAt = new Date().toISOString(); return { step }; }
        return finish(await call(supabaseUrl, serviceKey, "generate-gp-index"));
      }
      case "email-status": {
        // Look up delivery status of a Resend email id (body.email_id), for debugging deliverability.
        const id = String(body.email_id ?? "").trim();
        const key = Deno.env.get("RESEND_API_KEY") ?? "";
        if (!id || !key) { step.status = "error"; step.message = "email_id and RESEND_API_KEY required"; step.completedAt = new Date().toISOString(); return { step }; }
        const r = await fetch(`https://api.resend.com/emails/${id}`, { headers: { Authorization: `Bearer ${key.trim()}` } });
        const d = await r.json().catch(() => ({}));
        return finish({ ok: r.ok, data: { last_event: d.last_event, to: d.to, from: d.from, subject: d.subject, created_at: d.created_at }, error: r.ok ? undefined : JSON.stringify(d).slice(0, 300) });
      }
      case "send-test": {
        // Latest draft/approved issue → one address (body.test_email). Used for the editor's own preview.
        const to = String(body.test_email ?? (await editorInbox())).trim();
        if (!to) { step.status = "error"; step.message = "test_email required"; step.completedAt = new Date().toISOString(); return { step }; }
        const { data: issue } = await supabase.from("newsletters").select("id, subject").in("status", ["draft", "approved", "scheduled", "sent"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (!issue) { step.status = "skipped"; step.message = "no issue to send"; step.completedAt = new Date().toISOString(); return { step }; }
        return finish(await call(supabaseUrl, serviceKey, "send-newsletter", { newsletter_id: issue.id, test_email: to }), { newsletter_id: issue.id, to });
      }
      case "send-newsletter": {
        const issue = await findSendable();
        if (!issue) { step.status = "skipped"; step.message = autoSend ? `nothing to send (no approved issue and no draft built in the last ${MAX_DRAFT_AGE_HOURS} hours)` : "no approved issue — approve today's draft in the Editor's Desk, or set AUTO_SEND=true"; step.completedAt = new Date().toISOString(); return { step }; }
        // A draft is only auto-sent in the morning. A scheduler that fires the morning send in the
        // evening (GitHub did, on 2026-12-09) would otherwise mail tomorrow's issue tonight.
        // Approved issues and sends started by hand (late_ok) are not held to the window.
        if (issue.status === "draft" && !byHand && !inSendWindow()) {
          step.status = "skipped";
          step.message = `outside the morning send window (${SEND_WINDOW.from}am to ${SEND_WINDOW.until}am Central): draft #${issue.issue_number} was not sent. To send it now, run the send by hand.`;
          step.completedAt = new Date().toISOString();
          return { step, extra: { held_for_window: true } };
        }
        return finish(await call(supabaseUrl, serviceKey, "send-newsletter", { newsletter_id: issue.id }), { newsletter_id: issue.id });
      }
      case "send-deal-alerts": {
        // No alerts for an issue the window held back: they belong with the morning send.
        if (!byHand && !inSendWindow() && body.run_mode === "send") { step.status = "skipped"; step.message = "outside the morning send window"; step.completedAt = new Date().toISOString(); return { step }; }
        const { data: issue } = await supabase.from("newsletters").select("id").in("status", ["approved", "scheduled", "sending", "sent"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (!issue) { step.status = "skipped"; step.message = "no issue"; step.completedAt = new Date().toISOString(); return { step }; }
        return finish(await call(supabaseUrl, serviceKey, "send-deal-alerts", { newsletter_id: issue.id }));
      }
      default:
        step.status = "error"; step.message = `unknown step ${name}`; step.completedAt = new Date().toISOString();
        return { step };
    }
  };

  // ---- step mode (GitHub Action) -----------------------------------------------------------
  if (mode === "step") {
    const name = String(body.step ?? "");
    // Read-only, and deliberately not written to pipeline_runs: a row there would look like a
    // build in progress to scheduled-build.
    if (name === "build-status") {
      const now = new Date();
      const since = new Date(now.getTime() - FRESH_HOURS * 3600_000).toISOString();
      const { data: draft } = await supabase.from("newsletters").select("issue_number").in("edition", ["daily", "weekly"])
        .in("status", ["draft", "approved", "scheduled", "sending"]).gte("created_at", since).order("created_at", { ascending: false }).limit(1).maybeSingle();
      const win = buildWindow(now);
      const { data: backstop } = win ? await supabase.from("pipeline_backstop").select("run_id, finished, note").eq("day", chicago(now).day).eq("win", win).maybeSingle() : { data: null };
      const { data: backstopRun } = backstop ? await supabase.from("pipeline_runs").select("steps, completed_at").eq("id", backstop.run_id).maybeSingle() : { data: null };
      const hold = holdReason({ freshDraft: Boolean(draft), backstop: backstop ?? null, backstopRun: backstopRun ?? null, now });
      const message = hold === "building" ? "the Supabase scheduler is building tonight's draft" : hold === "draft" ? `draft #${draft?.issue_number} already exists` : "no draft and no build running";
      return json({ ok: true, hold, message });
    }
    const runId: string | undefined = body.run_id;
    const { step, extra } = await runStep(name);
    if (runId) {
      // Merge into the run's step log; repeated process-content steps collapse into one entry.
      const { data: run } = await supabase.from("pipeline_runs").select("id, steps, success").eq("id", runId).maybeSingle();
      const steps: Step[] = Array.isArray(run?.steps) ? (run!.steps as Step[]) : [];
      const idx = name === "process-content" ? steps.findIndex((s) => s.name === name) : -1;
      if (idx >= 0) {
        const prev = steps[idx];
        const m = prev.message?.match(/processed (\d+), created (\d+)/);
        const p = (m ? Number(m[1]) : 0) + Number(extra?.processed ?? 0), c = (m ? Number(m[2]) : 0) + Number(extra?.created ?? 0);
        steps[idx] = { ...prev, status: step.status === "error" ? "error" : prev.status, message: `processed ${p}, created ${c}, ${extra?.remaining ?? 0} remaining`, completedAt: step.completedAt };
      } else {
        steps.push(name === "process-content" ? { ...step, message: `processed ${extra?.processed ?? 0}, created ${extra?.created ?? 0}, ${extra?.remaining ?? 0} remaining` } : step);
      }
      const success = !steps.some((s) => s.status === "error");
      if (run) await supabase.from("pipeline_runs").update({ steps, success, completed_at: new Date().toISOString() }).eq("id", runId);
      else await supabase.from("pipeline_runs").insert({ id: runId, mode: String(body.run_mode ?? "step"), steps, success, started_at: step.startedAt, completed_at: new Date().toISOString() });
    }
    return json({ step, ...(extra ?? {}), ok: step.status !== "error" });
  }

  // ---- legacy single-call orchestration ----------------------------------------------------
  const startedAt = new Date().toISOString();
  const steps: Step[] = [];
  try {
    const seq: string[] = [];
    if (["full", "scrape", "full-send"].includes(mode)) seq.push("scrape-rss", "scrape-form-d", "scrape-pe-sources", "scrape-industry-news", "scrape-people-moves", "process-content");
    if (["full", "full-send"].includes(mode)) seq.push("generate-newsletter", "desk-report", "desk-write", "desk-stories", "desk-edit", "desk-headline", "generate-gp-index");
    if (["send", "full-send"].includes(mode)) seq.push("send-newsletter", "send-deal-alerts");
    for (const name of seq) {
      if (name === "process-content") {
        // Bounded loop: a few batches, then hand off to the next scheduled run if more remain.
        let total = 0, created = 0, remaining = 0;
        for (let i = 0; i < 4; i++) {
          const { step, extra } = await runStep("process-content");
          total += Number(extra?.processed ?? 0); created += Number(extra?.created ?? 0); remaining = Number(extra?.remaining ?? 0);
          if (step.status === "error" || !extra?.processed) break;
        }
        steps.push({ name, status: "success", message: `processed ${total}, created ${created}, ${remaining} remaining`, completedAt: new Date().toISOString() });
      } else {
        steps.push((await runStep(name)).step);
      }
    }
    const success = !steps.some((s) => s.status === "error");
    await supabase.from("pipeline_runs").insert({ mode, success, steps, started_at: startedAt, completed_at: new Date().toISOString() });
    return json({ message: `Pipeline finished (${mode})`, success, steps, completed_at: new Date().toISOString() });
  } catch (error) {
    console.error("pipeline", error);
    await supabase.from("pipeline_runs").insert({ mode, success: false, steps: [...steps, { name: "fatal", status: "error", message: String(error) }], started_at: startedAt, completed_at: new Date().toISOString() });
    return json({ error: String(error), steps }, 500);
  }
});
