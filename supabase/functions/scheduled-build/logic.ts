// Pure rules for the build backstop (no I/O), so they can be unit tested.

export interface Step { name: string; status: string; message?: string; startedAt?: string; completedAt?: string }

const SCRAPES = ["scrape-rss", "scrape-form-d", "scrape-pe-sources", "scrape-industry-news", "scrape-people-moves"];
export const FRESH_HOURS = 16;          // a draft newer than this is tonight's (or this morning's) draft
export const TICK_BUDGET_MS = 35_000;   // start another step only inside this much of the tick
export const STEP_TIMEOUT_MS = 105_000; // stop waiting for one step after this; the step itself may carry on
const MAX_GENERATE_TRIES = 3;
const DESK = ["desk-report", "desk-write", "desk-edit", "desk-headline"];
const MAX_CLASSIFY_BATCHES = 160;

export const chicago = (d: Date) => {
  const parts: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short", hour: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d)) parts[p.type] = p.value;
  return { weekday: parts.weekday, hour: Number(parts.hour), day: `${parts.year}-${parts.month}-${parts.day}` };
};

/** Which build window `now` falls in, if any. */
export function buildWindow(now: Date): "evening" | "morning" | null {
  const { weekday, hour } = chicago(now);
  if (["Sun", "Mon", "Tue", "Wed", "Thu"].includes(weekday) && hour >= 18) return "evening";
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

