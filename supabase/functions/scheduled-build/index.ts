import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { buildWindow, chicago, FRESH_HOURS, isSupabaseRun, nextStep, type Step, STEP_TIMEOUT_MS, TICK_BUDGET_MS, withFreshDraft } from "./logic.ts";

// The nightly build, driven by pg_cron inside Supabase (public.trigger_scheduled_build).
//
// This is the primary trigger. GitHub Actions (pipeline.yml) is the fallback: its scheduler has
// started the evening build 10 to 14 hours late and has dropped runs outright; on 2026-12-07 and
// 2026-12-08 no draft existed by morning and no issue went out. A scheduled GitHub build asks
// daily-newsletter-pipeline's build-status step first and holds back when this one is moving or
// has already made tonight's draft, so the two never build the same night twice.
//
// pg_cron calls it every three minutes. Each call (a "tick") does a little work and returns:
//   - Outside the build windows, or when a fresh draft exists, it does nothing.
//   - Evening window: Sunday to Thursday from 5pm Central (6pm in summer; see EVENING_FROM_HOUR),
//     for the next morning's issue. A usual night is done inside an hour; the target is 9pm.
//   - Morning window: Monday to Friday before 7am Central, as the last chance before the send.
//   - If another build (GitHub's) has been active in the last eight minutes, it waits.
//   - Otherwise it runs the same steps as pipeline.yml, in the same order, through
//     daily-newsletter-pipeline's step mode. Progress is read back from pipeline_runs, so a
//     tick that is cut off loses nothing: the next one carries on from the log.
// It never sends. The morning send (GitHub, then scheduled-send) picks the draft up.
//
// Auth: x-cron-token, checked against a Vault secret by public.verify_scheduled_send_token
// (service role only). verify_jwt is off for that reason.
// Body: { dry_run?: boolean, force_window?: boolean }. force_window ignores the clock (manual use).

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey);

  const token = req.headers.get("x-cron-token") ?? "";
  const { data: ok, error: authErr } = await supabase.rpc("verify_scheduled_send_token", { p_token: token });
  if (authErr || ok !== true) return json({ error: "Unauthorized" }, 401);

  const body = await req.json().catch(() => ({}));
  const dryRun = Boolean(body?.dry_run);
  const t0 = Date.now();
  const now = new Date();
  const win = buildWindow(now) ?? (body?.force_window ? "evening" : null);
  if (!win) return json({ skipped: true, message: "outside the build windows" });
  const today = chicago(now).day;

  // Morning: if today's issue is already out, there is nothing to build for.
  if (win === "morning") {
    const { data: sent } = await supabase.from("newsletters").select("issue_number, sent_at")
      .in("edition", ["daily", "weekly"]).in("status", ["sent", "sending"]).order("updated_at", { ascending: false }).limit(3);
    const out = (sent ?? []).find((n) => !n.sent_at || chicago(new Date(n.sent_at)).day === today);
    if (out) return json({ skipped: true, message: `Issue #${out.issue_number} already sent today` });
  }

  const { data: state } = await supabase.from("pipeline_backstop").select("*").eq("day", today).eq("win", win).maybeSingle();
  const setState = (patch: Record<string, unknown>) => supabase.from("pipeline_backstop").update(patch).eq("day", today).eq("win", win);
  if (state?.busy_until && new Date(state.busy_until).getTime() > now.getTime()) return json({ skipped: true, message: "a step is in flight" });
  if (state?.finished) return json({ skipped: true, message: `build already finished: ${state.note ?? ""}` });

  // A fresh draft exists. Usually that means the build happened. But if it is the draft our own
  // unfinished run just made, the writers' desk and the editor's preview are still to come.
  const since = new Date(now.getTime() - FRESH_HOURS * 3600_000).toISOString();
  const { data: draft } = await supabase.from("newsletters").select("issue_number, created_at")
    .in("edition", ["daily", "weekly"]).in("status", ["draft", "approved", "scheduled", "sending"]).gte("created_at", since)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (draft) {
    let ourSteps: Step[] = [];
    if (state && !state.finished) {
      const { data: ours } = await supabase.from("pipeline_runs").select("steps").eq("id", state.run_id).maybeSingle();
      ourSteps = Array.isArray(ours?.steps) ? (ours!.steps as Step[]) : [];
    }
    const what = withFreshDraft(state ?? null, ourSteps, Number(state?.attempts?.["generate-newsletter"] ?? 0) > 0);
    if (what === "skip") return json({ skipped: true, message: `Draft #${draft.issue_number} is ready` });
    if (what === "yield") {
      if (!dryRun) await setState({ finished: true, busy_until: null, note: `draft #${draft.issue_number} was built by another run; stopped` });
      return json({ skipped: true, message: `Draft #${draft.issue_number} was built by another run` });
    }
  }

  // Recent full runs by GitHub (ours carry a "backstop" step).
  const { data: runs } = await supabase.from("pipeline_runs").select("id, steps, started_at, completed_at")
    .eq("mode", "full").gte("started_at", new Date(now.getTime() - 5 * 3600_000).toISOString()).order("started_at", { ascending: false });
  const other = (runs ?? []).find((r) => !isSupabaseRun(r) && r.completed_at && now.getTime() - new Date(r.completed_at).getTime() < 8 * 60_000);
  if (other) return json({ skipped: true, message: "another build is running; waiting" });

  if (dryRun) return json({ dry_run: true, window: win, would: state ? "continue the backstop build" : "start a backstop build", run_id: state?.run_id ?? null });

  let runId: string = state?.run_id;
  // How many times each step has been asked for. A step that never answers and never logs
  // itself (a timeout upstream) is given up on, so one dead scraper cannot stall the build.
  const attempts: Record<string, number> = { ...(state?.attempts ?? {}) };
  let classifyDone: boolean = state?.classify_done ?? false;
  if (!state) {
    runId = crypto.randomUUID();
    const at = now.toISOString();
    const { error: insErr } = await supabase.from("pipeline_backstop").insert({ day: today, win, run_id: runId, busy_until: new Date(now.getTime() + 60_000).toISOString() });
    if (insErr) return json({ skipped: true, message: `another tick started first: ${insErr.message}` });
    await supabase.from("pipeline_runs").insert({
      id: runId, mode: "full", success: true, started_at: at, completed_at: at,
      steps: [{ name: "backstop", status: "success", message: `Supabase build: no draft ${win === "evening" ? "this evening" : "this morning"} and no build running, so the Supabase scheduler is building it`, startedAt: at, completedAt: at }],
    });
    console.log(`[scheduled-build] starting backstop run ${runId} (${win})`);
  }

  const readSteps = async (): Promise<Step[]> => {
    const { data } = await supabase.from("pipeline_runs").select("steps").eq("id", runId).maybeSingle();
    return Array.isArray(data?.steps) ? (data!.steps as Step[]) : [];
  };

  const ran: string[] = [];
  let outcome = "in progress";
  while (true) {
    const steps = await readSteps();
    const next = nextStep(steps, { batches: attempts["process-content"] ?? 0, done: classifyDone });
    if (next === "done" || next === "failed") {
      const { data: built } = await supabase.from("newsletters").select("issue_number").in("status", ["draft", "approved", "scheduled"]).gte("created_at", since).order("created_at", { ascending: false }).limit(1).maybeSingle();
      outcome = next === "failed" ? "generate-newsletter failed three times" : built ? `draft #${built.issue_number} built` : "build ran but the generator made no draft (nothing new to include)";
      await setState({ finished: true, busy_until: null, note: outcome });
      // Editor's preview, same as pipeline.yml: the new draft goes to the editor address now.
      if (built) {
        try {
          const pr = await fetch(`${supabaseUrl}/functions/v1/daily-newsletter-pipeline`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceKey}` },
            body: JSON.stringify({ mode: "step", step: "send-test", run_id: runId, run_mode: "full" }),
            signal: AbortSignal.timeout(60_000),
          });
          console.log(`[scheduled-build] draft preview: HTTP ${pr.status}`);
        } catch (e) { console.log(`[scheduled-build] draft preview failed: ${String(e)}`); }
      }
      break;
    }
    const name = next.name;
    const maxTries = name === "generate-newsletter" ? 3 : name.startsWith("desk-") ? 1 : 2;
    if (name !== "process-content" && (attempts[name] ?? 0) >= maxTries) {
      const at = new Date().toISOString();
      // A desk stage that never answered is skipped, not failed: the draft is built either way.
      if (name.startsWith("desk-")) await supabase.from("pipeline_runs").update({ steps: [...steps, { name, status: "skipped", message: `backstop: no answer after ${maxTries} tries; the draft stands as it was`, startedAt: at, completedAt: at }] }).eq("id", runId);
      else await supabase.from("pipeline_runs").update({ steps: [...steps, { name, status: "error", message: `backstop: no answer after ${maxTries} tries`, startedAt: at, completedAt: at }], success: false, completed_at: at }).eq("id", runId);
      continue;
    }
    if (Date.now() - t0 > TICK_BUDGET_MS) break;
    attempts[name] = (attempts[name] ?? 0) + 1;
    await setState({ busy_until: new Date(Date.now() + STEP_TIMEOUT_MS + 45_000).toISOString(), attempts });
    ran.push(name);
    try {
      const r = await fetch(`${supabaseUrl}/functions/v1/daily-newsletter-pipeline`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceKey}` },
        body: JSON.stringify({ mode: "step", step: name, run_id: runId, run_mode: "full", ...(next.limit ? { limit: next.limit } : {}) }),
        signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
      });
      const d = await r.json().catch(() => ({}));
      console.log(`[scheduled-build] ${name}: HTTP ${r.status} ${JSON.stringify(d).slice(0, 200)}`);
      // Same stop rule as pipeline.yml: the queue is empty, a batch classified nothing, or the call failed.
      if (name === "process-content" && (!r.ok || Number(d?.remaining ?? 0) === 0 || Number(d?.processed ?? 0) === 0)) { classifyDone = true; await setState({ classify_done: true }); }
      await setState({ busy_until: null });
    } catch (e) {
      // Timed out waiting. The step may still finish and log itself; busy_until keeps the next tick off it.
      console.log(`[scheduled-build] ${name}: ${String(e)}`);
      // Three classifier timeouts: stop classifying and draft from what is already classified.
      if (name === "process-content") {
        attempts["classify-timeouts"] = (attempts["classify-timeouts"] ?? 0) + 1;
        await setState({ attempts, ...(attempts["classify-timeouts"] >= 3 ? { classify_done: true } : {}) });
      }
      break;
    }
  }

  return json({ ok: true, window: win, run_id: runId, ran, outcome });
});
