import { priorRun, radarRanBefore, ranBefore } from "../repeats.ts";

const eq = (a: unknown, b: unknown, msg: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };

// Placeholder companies: fixtures, not reporting.
const prior = priorRun([
  { content: { deal_tracker: [{ target: "Heat Seal LLC" }, { target: "Excel Industries (Hustler Turf Equipment)" }], below_radar: [{ headline: "Example Partners added Clearwater Tool & Mold to its platform" }] } },
  { content: null },
]);

Deno.test("a deal an earlier issue carried does not run again, under any of its names", () => {
  eq(ranBefore("Heat Seal", prior), true, "suffix");
  eq(ranBefore("Excel Industries", prior), true, "parenthetical");
  eq(ranBefore("Clearwater Tool & Mold", prior), true, "named in a radar headline");
  eq(ranBefore("Acme Dry Ice and Ice", prior), false, "new company");
  eq(ranBefore("", prior), false, "blank");
});

Deno.test("a short name is not matched inside an unrelated headline", () => {
  const p = priorRun([{ content: { below_radar: [{ headline: "Sponsor adds Ace Hardware Supply" }] } }]);
  eq(ranBefore("Ace", p), false, "short");
});

Deno.test("a radar item repeats when its headline ran or it names a company already carried", () => {
  eq(radarRanBefore("Example Partners added Clearwater Tool & Mold to its platform", prior), true, "same headline");
  eq(radarRanBefore("Sponsor 4 buys Heat Seal", prior), true, "names a carried company");
  eq(radarRanBefore("Sponsor 4 buys Northfield Pallet", prior), false, "new");
});
