// The writers' desk. Runs after generate-newsletter has drafted the issue, in five short stages,
// each its own invocation so none runs long:
//
//   report    picks the few deals worth reporting and builds a packet on each: the source page
//             itself, cited facts from a web search, and the sponsor's history in our tracker.
//   write     rewrites the Lede as one reported story and writes takes from the packets. A take
//             runs only when it adds something the item does not already say.
//   stories   writes a full news story on each reported deal, checked sentence by sentence against
//             its packet, and saves it to the deal's page on the site. The issue keeps a short
//             version and the address, and the email links to it.
//   edit      a second pass whose only job is cutting: restated takes, one sentence frame used
//             three times, bookkeeping showing through, a table read aloud. Then tiers the deals.
//   headline  a dozen subject lines, scored against the rules in _shared/desk.ts; the best one runs.
//
// The desk never holds an issue and never blocks a send. Every stage is optional: if one fails
// or is skipped, the draft as it stood goes out. Set DESK=off to turn the whole thing off.
// What the desk worked from and what it changed is kept in issue_desk (staff only), never in the
// issue's own content, which the public page reads.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getStaff, isInternalCall, unauthorized } from "../_shared/auth.ts";
import type { NewsletterContentV2 } from "../_shared/content.ts";
import { type DeskRow, type Issue, type Packet, type RadarTake, type Stage, stageEdit, stageHeadline, stageReport, STAGES, stageStories, stageWrite, startStage } from "./stages.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-pipeline-secret",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------
serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  startStage();
  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    if (!isInternalCall(req) && !(await getStaff(req, supabase))) return unauthorized(corsHeaders);
    const body = await req.json().catch(() => ({})) as { stage?: string; newsletter_id?: string; force?: boolean };
    const stage = body.stage as Stage;
    if (!STAGES.includes(stage)) return json({ error: `stage must be one of ${STAGES.join(", ")}` }, 400);
    if ((Deno.env.get("DESK") ?? "on").toLowerCase() === "off") return json({ skipped: true, message: "The desk is off (DESK=off)." });

    // Tonight's draft, and only a draft: an approved or sent issue is never touched.
    let q = supabase.from("newsletters").select("id, subject, preheader, issue_number, edition, content, status, created_at, updated_at");
    q = body.newsletter_id ? q.eq("id", body.newsletter_id) : q.eq("status", "draft").gte("created_at", new Date(Date.now() - 16 * 3600_000).toISOString());
    const { data: row } = await q.order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!row) return json({ skipped: true, message: "No draft from tonight's build." });
    if (row.status !== "draft") return json({ skipped: true, message: `Issue #${row.issue_number} is ${row.status}; the desk only works on drafts.` });
    const issue = row as unknown as Issue;
    if (!issue.content || issue.content.version !== 2 || issue.content.edition === "special") return json({ skipped: true, message: "Not a daily or weekly issue." });

    const { data: existing } = await supabase.from("issue_desk").select("*").eq("newsletter_id", issue.id).maybeSingle();
    const desk: DeskRow = (existing as DeskRow | null) ?? { newsletter_id: issue.id, before: null, packets: [], notes: [], headline: null, stages: {} };
    if (desk.stages?.[stage] && !body.force) return json({ skipped: true, message: `The ${stage} stage already ran for issue #${issue.issue_number}.` });
    // The draft as the first pass left it, kept once, so the two versions can be laid side by side.
    const c = issue.content;
    desk.before ??= {
      subject: issue.subject, preheader: issue.preheader, editors_note: c.editors_note,
      deal_takes: (c.deal_tracker ?? []).filter((d) => d.editor_take).map((d) => ({ deal: `${d.sponsor} / ${d.target}`, take: d.editor_take })),
      radar_takes: ((c.below_radar ?? []) as RadarTake[]).filter((r) => r.take).map((r) => ({ item: r.headline, take: r.take })),
    };

    const said: string[] = [];
    const run = { report: stageReport, write: stageWrite, stories: stageStories, edit: stageEdit, headline: stageHeadline }[stage];
    const result = await run(supabase, issue, desk, said) as { packets?: Packet[]; content?: NewsletterContentV2; subject?: string; preheader?: string | null; headline?: unknown };

    const patch: Record<string, unknown> = {};
    if (result.content) patch.content = result.content;
    if (result.subject) { patch.subject = result.subject; patch.preheader = result.preheader ?? null; }
    if (Object.keys(patch).length) {
      // Only while it is still the draft this stage read: if it was approved, sent, or edited by
      // someone else (the editor, another stage, the pre-send check) in the meantime, leave it be.
      let u = supabase.from("newsletters").update(patch).eq("id", issue.id).eq("status", "draft");
      if (row.updated_at) u = u.eq("updated_at", row.updated_at);
      const { data: saved, error } = await u.select("id");
      if (error) throw new Error(error.message);
      if (!saved?.length) { said.push("The issue changed while this stage ran; nothing was saved."); for (const k of Object.keys(patch)) delete patch[k]; delete result.packets; delete result.headline; }
    }
    const at = new Date().toISOString();
    const { error: deskErr } = await supabase.from("issue_desk").upsert({
      newsletter_id: issue.id, before: desk.before, packets: result.packets ?? desk.packets ?? [],
      notes: [...(desk.notes ?? []), ...said.map((what) => ({ stage, at, what }))].slice(-400),
      headline: result.headline ?? desk.headline ?? null, stages: { ...(desk.stages ?? {}), [stage]: at }, updated_at: at,
    });
    if (deskErr) console.warn("issue_desk not saved:", deskErr.message);
    console.log(`[edit-desk] ${stage} #${issue.issue_number}: ${said.join(" | ")}`);
    return json({ stage, issue_number: issue.issue_number, changed: Object.keys(patch), notes: said.slice(0, 12) });
  } catch (error) {
    console.error("edit-desk", error);
    return json({ error: String(error) }, 500);
  }
});
