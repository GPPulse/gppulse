import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { SITE } from "@/lib/site";
import { FAQS, PRINCIPLES, EDITOR_BIO } from "../../api/_lib/copy.js";

// The letter is unsigned. Nothing a reader, a search engine or a subscriber sees may name or
// locate the person who edits it. The words to look for are kept out of the repo: CI reads them
// from the ANONYMITY_NAMES secret (comma-separated); without it these checks are skipped.
const words = (process.env.ANONYMITY_NAMES ?? "").split(",").map((w) => w.trim()).filter(Boolean)
  .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const NAMES = new RegExp(words.map((w) => `\\b${w}\\b`).join("|") || "$^", "i");

describe.skipIf(!words.length)("the publication is anonymous", () => {
  it("site copy names nobody", () => {
    expect(JSON.stringify(SITE)).not.toMatch(NAMES);
    expect(JSON.stringify([FAQS, PRINCIPLES, EDITOR_BIO])).not.toMatch(NAMES);
  });

  it.each([
    "api/_lib/core.js", "api/_lib/pages.js", "api/_lib/copy.js", "api/llms.js",
    "src/components/landing/Editor.tsx", "src/pages/About.tsx", "index.html",
    "supabase/functions/_shared/config.ts", "supabase/functions/_shared/email.ts",
  ])("%s names nobody", (file) => {
    expect(readFileSync(file, "utf8")).not.toMatch(NAMES);
  });
});
