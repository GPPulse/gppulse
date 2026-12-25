import { buildWindow, holdReason, isSupabaseRun, nextStep, type Step, tickBudget, withFreshDraft } from "../../scheduled-build/logic.ts";

const assertEquals = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };

const ok = (name: string, message = ""): Step => ({ name, status: "success", message });
const scrapes = ["scrape-rss", "scrape-form-d", "scrape-pe-sources", "scrape-industry-news", "scrape-people-moves"].map((n) => ok(n));
const fresh = { batches: 0, done: false };

Deno.test("build windows follow Central time, not UTC", () => {
  assertEquals(buildWindow(new Date("2026-12-08T00:05:00Z")), "evening"); // Mon 6:05pm CST
  assertEquals(buildWindow(new Date("2026-12-07T23:00:00Z")), "evening"); // Mon 5:00pm CST: the first pg_cron tick
  assertEquals(buildWindow(new Date("2026-12-07T22:57:00Z")), null);      // Mon 4:57pm CST
  assertEquals(buildWindow(new Date("2026-07-06T22:10:00Z")), "evening"); // Mon 5:10pm CDT (pg_cron's first tick is 6pm in summer)
  assertEquals(buildWindow(new Date("2026-12-07T02:54:00Z")), "evening"); // Sun 8:54pm CST
  assertEquals(buildWindow(new Date("2026-12-08T10:00:00Z")), "morning"); // Tue 4am CST
  assertEquals(buildWindow(new Date("2026-12-08T13:30:00Z")), null);      // Tue 7:30am CST
  assertEquals(buildWindow(new Date("2026-12-05T01:00:00Z")), null);      // Fri 7pm CST: no Saturday daily
  assertEquals(buildWindow(new Date("2026-12-05T10:00:00Z")), null);      // Sat 4am CST
  assertEquals(buildWindow(new Date("2026-07-06T23:10:00Z")), "evening"); // Mon 6:10pm CDT
});

Deno.test("steps run in pipeline order and resume from the log", () => {
  assertEquals(nextStep([ok("backstop")], fresh), { name: "scrape-rss" });
  assertEquals(nextStep([ok("backstop"), ...scrapes.slice(0, 2)], fresh), { name: "scrape-pe-sources" });
  assertEquals(nextStep(scrapes, fresh), { name: "process-content", limit: 8 });
  assertEquals(nextStep([...scrapes, ok("process-content", "processed 8, created 1, 40 remaining")], { batches: 1, done: false }), { name: "process-content", limit: 8 });
  assertEquals(nextStep([...scrapes, ok("process-content", "processed 48, created 3, 0 remaining")], { batches: 6, done: true }), { name: "generate-gp-index" });
  assertEquals(nextStep([...scrapes, ok("process-content", "processed 0, created 0, 12 remaining")], { batches: 2, done: true }), { name: "generate-gp-index" });
});

Deno.test("a failed scrape or classifier does not block the draft; the generator gets three tries", () => {
  const failed = scrapes.map((s, i) => (i === 2 ? { ...s, status: "error" } : s));
  const upTo = [...failed, { name: "process-content", status: "error", message: "processed 8, created 0, 90 remaining" }, { name: "generate-gp-index", status: "skipped" }];
  assertEquals(nextStep(upTo, { batches: 1, done: false }), { name: "generate-newsletter" });
  const err = { name: "generate-newsletter", status: "error" };
  assertEquals(nextStep([...upTo, err, err], fresh), { name: "generate-newsletter" });
  assertEquals(nextStep([...upTo, err, err, err], fresh), "failed");
  // Once the draft exists the writers' desk gets one try per stage, and a stage that failed is not a failed build.
  const built = [...upTo, err, ok("generate-newsletter")];
  assertEquals(nextStep(built, fresh), { name: "desk-report" });
  assertEquals(nextStep([...built, ok("desk-report"), { name: "desk-write", status: "skipped" }], fresh), { name: "desk-stories" });
  assertEquals(nextStep([...built, ok("desk-report"), ok("desk-write"), { name: "desk-stories", status: "skipped" }], fresh), { name: "desk-edit" });
  assertEquals(nextStep([...built, ok("desk-report"), ok("desk-write"), ok("desk-stories"), { name: "desk-edit", status: "error" }, ok("desk-headline")], fresh), "done");
});

Deno.test("Dec 13: our own draft does not end the run before the writers' desk", () => {
  const run = [ok("backstop"), ...scrapes, ok("process-content", "processed 176, created 28, 0 remaining"), { name: "generate-gp-index", status: "skipped" }, ok("generate-newsletter")];
  const open = { finished: false };
  // The tick after generate-newsletter: a fresh draft exists and it is ours. Carry on to the desk.
  assertEquals(withFreshDraft(open, run), "continue");
  assertEquals(nextStep(run, { batches: 22, done: true }), { name: "desk-report" });
  // The generator was asked but has not logged itself yet: still ours.
  assertEquals(withFreshDraft(open, run.slice(0, -1), true), "continue");
  // We were still scraping when GitHub's build made the draft: stop, do not touch its draft.
  assertEquals(withFreshDraft(open, [ok("backstop"), ...scrapes.slice(0, 2)]), "yield");
  // No run of ours, or one already finished: the build happened.
  assertEquals(withFreshDraft(null, []), "skip");
  assertEquals(withFreshDraft({ finished: true }, run), "skip");
});

Deno.test("a scheduled GitHub build holds back while Supabase builds, and never drafts twice", () => {
  const now = new Date("2026-12-15T00:20:00Z");
  const moving = { steps: [ok("backstop")], completed_at: "2026-12-15T00:17:30Z" };
  const stalled = { steps: [ok("backstop")], completed_at: "2026-12-14T23:40:00Z" };
  // Supabase is mid-build: GitHub does nothing, with or without a draft yet.
  assertEquals(holdReason({ freshDraft: false, backstop: { finished: false }, backstopRun: moving, now }), "building");
  assertEquals(holdReason({ freshDraft: true, backstop: { finished: false }, backstopRun: moving, now }), "building");
  // Supabase finished and the draft exists: GitHub may scrape, but does not draft or re-run the desk.
  assertEquals(holdReason({ freshDraft: true, backstop: { finished: true }, backstopRun: moving, now }), "draft");
  // GitHub's own earlier build made the draft: same answer.
  assertEquals(holdReason({ freshDraft: true, backstop: null, backstopRun: null, now }), "draft");
  // Nothing built and nothing moving: GitHub is the fallback and builds.
  assertEquals(holdReason({ freshDraft: false, backstop: null, backstopRun: null, now }), null);
  // A Supabase build that stopped moving 40 minutes ago with no draft does not block the fallback.
  assertEquals(holdReason({ freshDraft: false, backstop: { finished: false }, backstopRun: stalled, now }), null);
  assertEquals(isSupabaseRun(moving), true);
  assertEquals(isSupabaseRun({ steps: scrapes }), false);
});

Deno.test("a tick keeps starting classifier batches for longer than other steps", () => {
  assertEquals(tickBudget("process-content"), 60_000);
  assertEquals(tickBudget("generate-newsletter"), 35_000);
  assertEquals(tickBudget("scrape-rss"), 35_000);
});
