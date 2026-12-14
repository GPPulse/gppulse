import { buildWindow, nextStep, type Step } from "../../scheduled-build/logic.ts";

const assertEquals = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };

const ok = (name: string, message = ""): Step => ({ name, status: "success", message });
const scrapes = ["scrape-rss", "scrape-form-d", "scrape-pe-sources", "scrape-industry-news", "scrape-people-moves"].map((n) => ok(n));
const fresh = { batches: 0, done: false };

Deno.test("build windows follow Central time, not UTC", () => {
  assertEquals(buildWindow(new Date("2026-12-08T00:05:00Z")), "evening"); // Mon 6:05pm CST
  assertEquals(buildWindow(new Date("2026-12-07T23:30:00Z")), null);      // Mon 5:30pm CST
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
  assertEquals(nextStep([...built, ok("desk-report"), { name: "desk-write", status: "skipped" }], fresh), { name: "desk-edit" });
  assertEquals(nextStep([...built, ok("desk-report"), ok("desk-write"), { name: "desk-edit", status: "error" }, ok("desk-headline")], fresh), "done");
});
