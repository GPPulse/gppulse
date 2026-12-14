import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Fallback morning send, driven by pg_cron inside Supabase (public.trigger_scheduled_send).
// The primary trigger is the GitHub Actions schedule; on 2026-12-02 it did not fire and no
// issue went out. This function sends today's issue only if nothing has been sent today.
//
// Rules:
//   - Weekdays only (America/Chicago).
//   - If today's issue was already sent, or one is mid-send, do nothing.
//   - Only an issue built in the last 20 hours is eligible (body.max_age_hours, 1 to 48, for a
//     manual late send), so an old draft is never sent.
//   - The weekday issue is edition "daily", or "weekly" on Fridays (the week-in-review). The
//     Saturday Weekend Reading ("special") is never sent from here.
//   - It calls the existing send-newsletter function, so the draft/approval gate (AUTO_SEND)
//     still applies. It never forces a send.
// Auth: the caller presents x-cron-token, checked against a Vault secret by
// public.verify_scheduled_send_token (service role only). verify_jwt is off for that reason.

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

interface Step { name: string; status: "success" | "error" | "skipped"; message?: string; startedAt?: string; completedAt?: string }

const WEEKDAY_EDITIONS = ["daily", "weekly"];
const chicagoDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(d);
const chicagoWeekday = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short" }).format(d);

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
  const maxAgeHours = Math.min(Math.max(Number(body?.max_age_hours ?? 20) || 20, 1), 48);
  const now = new Date();
  const today = chicagoDay(now);

  if (["Sat", "Sun"].includes(chicagoWeekday(now))) return json({ skipped: true, message: "weekend" });

  // Already out today, or in progress?
  const { data: recent, error: recentErr } = await supabase
    .from("newsletters").select("id, issue_number, status, sent_at, updated_at")
    .in("edition", WEEKDAY_EDITIONS).in("status", ["sent", "sending"])
    .order("updated_at", { ascending: false }).limit(5);
  if (recentErr) return json({ error: recentErr.message }, 500);
  const sentToday = (recent ?? []).find((n) => n.status === "sent" && n.sent_at && chicagoDay(new Date(n.sent_at)) === today);
  if (sentToday) return json({ skipped: true, message: `Issue #${sentToday.issue_number} already sent today` });
  const sending = (recent ?? []).find((n) => n.status === "sending");
  if (sending) return json({ skipped: true, message: `Issue #${sending.issue_number} is mid-send` });

  const startedAt = now.toISOString();
  const steps: Step[] = [];
  const logRun = async () => {
    if (dryRun) return;
    await supabase.from("pipeline_runs").insert({
      mode: "send", success: !steps.some((s) => s.status === "error"), steps,
      started_at: startedAt, completed_at: new Date().toISOString(),
    });
  };

  // Today's issue: the newest unsent weekday issue built inside the window.
  const since = new Date(now.getTime() - maxAgeHours * 3600 * 1000).toISOString();
  const { data: issue } = await supabase
    .from("newsletters").select("id, issue_number, subject, status, created_at")
    .in("edition", WEEKDAY_EDITIONS).in("status", ["draft", "approved", "scheduled"]).gte("created_at", since)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();

  if (!issue) {
    steps.push({ name: "send-newsletter", status: "error", message: `fallback send: no issue was built in the last ${maxAgeHours} hours, nothing to send`, startedAt, completedAt: new Date().toISOString() });
    await logRun();
    return json({ ok: false, message: steps[0].message });
  }

  if (dryRun) return json({ dry_run: true, would_send: issue });

  const call = async (fn: string, payload: Record<string, unknown>) => {
    const step: Step = { name: fn, status: "success", startedAt: new Date().toISOString() };
    try {
      const r = await fetch(`${supabaseUrl}/functions/v1/${fn}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceKey}` },
        body: JSON.stringify(payload),
      });
      const data = await r.json().catch(() => ({}));
      step.status = r.ok ? "success" : "error";
      step.message = `fallback send: ${JSON.stringify(data).slice(0, 560)}`;
    } catch (e) {
      step.status = "error";
      step.message = `fallback send: ${String(e)}`;
    }
    step.completedAt = new Date().toISOString();
    console.log(`[scheduled-send] ${fn}: ${step.status} ${step.message ?? ""}`);
    steps.push(step);
    return step;
  };

  const sendStep = await call("send-newsletter", { newsletter_id: issue.id });
  if (sendStep.status === "success") await call("send-deal-alerts", { newsletter_id: issue.id });
  await logRun();

  return json({ ok: sendStep.status === "success", issue_number: issue.issue_number, steps });
});
