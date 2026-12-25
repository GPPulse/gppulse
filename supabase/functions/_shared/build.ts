// Pure rules for the nightly build (no I/O), so they can be unit tested.
//
// Since 2026-12-14 the Supabase scheduler (pg_cron -> scheduled-build) is the primary trigger
// for the nightly build and GitHub's cron is the fallback. GitHub started the evening build
// 10 to 14 hours late on Dec 10 to Dec 14. The two are kept off each other by holdReason():
// GitHub asks before it builds, and scheduled-build waits while a GitHub build is moving.

export interface Step { name: string; status: string; message?: string; startedAt?: string; completedAt?: string }

const SCRAPES = ["scrape-rss", "scrape-form-d", "scrape-pe-sources", "scrape-industry-news", "scrape-people-moves"];
export const FRESH_HOURS = 16;          // a draft newer than this is tonight's (or this morning's) draft
export const TICK_BUDGET_MS = 35_000;   // start another step only inside this much of the tick
// Classifier batches are short, so a tick may start them for longer. On Dec 13 the build
// classified 22 batches (176 items) in 27 minutes, about 2.4 batches a tick. If a late batch
// runs long the tick is cut off, the batch still finishes and logs itself, and busy_until
// keeps the next tick off it.
export const CLASSIFY_BUDGET_MS = 60_000;
export const tickBudget = (step: string) => (step === "process-content" ? CLASSIFY_BUDGET_MS : TICK_BUDGET_MS);
export const STEP_TIMEOUT_MS = 105_000; // stop waiting for one step after this; the step itself may carry on
const MAX_GENERATE_TRIES = 3;
const DESK = ["desk-report", "desk-write", "desk-stories", "desk-edit", "desk-headline"];
const MAX_CLASSIFY_BATCHES = 160;

export const chicago = (d: Date) => {
  const parts: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short", hour: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d)) parts[p.type] = p.value;
  return { weekday: parts.weekday, hour: Number(parts.hour), day: `${parts.year}-${parts.month}-${parts.day}` };
};

/**
 * First Central hour of the evening build. pg_cron ticks from 23:00 UTC, which is 5pm Central in
 * winter and 6pm in summer, so the build starts at 5pm (winter) or 6pm (summer) and has until 9pm.
 */
export const EVENING_FROM_HOUR = 17;

/** Which build window `now` falls in, if any. */
export function buildWindow(now: Date): "evening" | "morning" | null {
  const { weekday, hour } = chicago(now);
  if (["Sun", "Mon", "Tue", "Wed", "Thu"].includes(weekday) && hour >= EVENING_FROM_HOUR) return "evening";
  if (["Mon", "Tue", "Wed", "Thu", "Fri"].includes(weekday) && hour < 7) return "morning";
  return null;
}

/** The next step for a backstop run, from the steps already logged against it. */
export function nextStep(steps: Step[], classify: { batches: number; done: boolean }): { name: string; limit?: number } | "done" | "failed" {
  const has = (n: string) => steps.some((s) => s.name === n);
  for (const s of SCRAPES) if (!has(s)) return { name: s };
  const pc = steps.find((s) => s.name === "process-content");
  const remaining = pc ? Number(pc.message?.match(/(\d+) remaining/)?.[1] ?? 0) : -1;
  if ((!pc && !classify.done) || (pc && pc.status !== "error" && remaining > 0 && !classify.done && classify.batches < MAX_CLASSIFY_BATCHES)) return { name: "process-content", limit: 8 };
  if (!has("generate-gp-index")) return { name: "generate-gp-index" };
  const gens = steps.filter((s) => s.name === "generate-newsletter");
  if (gens.some((s) => s.status === "success")) {
    // The writers' desk, one try per stage. A stage that failed is not retried and never fails the build.
    for (const d of DESK) if (!has(d)) return { name: d };
    return "done";
  }
  if (gens.length >= MAX_GENERATE_TRIES) return "failed";
  return { name: "generate-newsletter" };
}


// ---- keeping the two schedulers off each other --------------------------------------------------

export interface BackstopState { finished: boolean; note?: string | null }
export interface RunRow { steps: unknown; completed_at?: string | null }

/** A run started by scheduled-build carries a "backstop" step; GitHub's runs do not. */
export const isSupabaseRun = (r: { steps: unknown }) => Array.isArray(r.steps) && (r.steps as Step[]).some((s) => s.name === "backstop");

/** A run counts as moving while one of its steps finished this recently. */
export const ACTIVE_MINUTES = 12;

/**
 * What scheduled-build should do with a fresh draft on the table.
 *   "continue": this is our own unfinished run and it made the draft: carry on (the writers'
 *               desk and the editor's preview still have to run). Before this rule the tick
 *               after generate-newsletter saw the draft, returned "draft is ready" and never
 *               came back: on Dec 13 the desk did not run and the run was never marked finished.
 *   "yield":    our run is unfinished and never reached the generator, so someone else made the
 *               draft: stop, mark it finished.
 *   "skip":     no run of ours is open: the build happened.
 */
export function withFreshDraft(state: BackstopState | null, ourSteps: Step[], askedToGenerate = false): "continue" | "yield" | "skip" {
  if (!state || state.finished) return "skip";
  // askedToGenerate: we called the generator and it has not logged itself yet (a slow answer).
  // The draft is ours; the next generate call answers "already exists" and the desk follows.
  return askedToGenerate || ourSteps.some((s) => s.name === "generate-newsletter" && s.status === "success") ? "continue" : "yield";
}

/**
 * Why a scheduled GitHub build should hold back, or null if it should build.
 *   "building": a Supabase build is moving right now. Do nothing; two classifiers on one queue
 *               would read the same items twice.
 *   "draft":    tonight's draft exists. Scrape and classify if you like, but do not draft and
 *               do not run the writers' desk again (on Dec 14 a late GitHub run rewrote the
 *               draft at 3:42am, one minute after the pre-send check had read it).
 */
export function holdReason(a: { freshDraft: boolean; backstop: BackstopState | null; backstopRun: RunRow | null; now: Date }): "building" | "draft" | null {
  const last = a.backstopRun?.completed_at ? new Date(a.backstopRun.completed_at).getTime() : 0;
  const moving = Boolean(a.backstop && !a.backstop.finished && a.now.getTime() - last < ACTIVE_MINUTES * 60_000);
  if (moving) return "building";
  return a.freshDraft ? "draft" : null;
}
