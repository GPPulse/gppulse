import { SubscribeForm } from "./SubscribeForm";
import { DealTape } from "./DealTape";
import { SITE } from "@/lib/site";
import { useLiveDeals, type LiveDeal } from "@/hooks/useLiveDeals";

export const TYPE_LABEL: Record<string, string> = { platform: "Platform", "add-on": "Add-on", exit: "Exit", recap: "Recap", growth: "Growth", "carve-out": "Carve-out", secondary: "Secondary", other: "Deal" };

// Shown only if the tracker cannot be reached. Real deals from the Nov 19, 2026 issue.
const FALLBACK: LiveDeal[] = [
  { id: "f1", headline: "Linx Partners adds on Palmetto State Transportation", path: null, type: "add-on", where: "Transportation, SC", day: null, quiet: true },
  { id: "f2", headline: "Ridgemont Equity Partners recapitalizes SRM", path: null, type: "recap", where: "Business Services", day: null, quiet: true },
  { id: "f3", headline: "Tonka Bay Equity Partners acquires AFI Industries", path: null, type: "platform", where: "Industrials, IL", day: null, quiet: false },
  { id: "f4", headline: "Compass Group Equity Partners adds on Cahaba", path: null, type: "add-on", where: "Healthcare, AL", day: null, quiet: false },
];

const shortDay = (iso: string | null) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
};

const Ledger = ({ deals, loading, week, total, sponsors }: { deals: LiveDeal[]; loading: boolean; week: number; total: number; sponsors: number }) => (
  <div className="bg-background text-foreground border-2 border-background shadow-[6px_6px_0_0_hsl(var(--accent-ink))] md:shadow-[12px_12px_0_0_hsl(var(--accent-ink))]">
    <div className="flex items-baseline justify-between gap-4 border-b-2 border-foreground px-5 py-3.5">
      <h2 className="text-[15px] font-bold leading-tight">Just added to the deal tracker</h2>
      {week > 0 && <p className="shrink-0 text-[13px] tabular-nums text-foreground/60">{week} in the last 7 days</p>}
    </div>
    <ol className="divide-y divide-foreground/15">
      {loading
        ? Array.from({ length: 7 }, (_, i) => (
            <li key={i} className="px-5 py-3"><span className="block h-4 w-4/5 animate-pulse bg-secondary" /><span className="mt-2 block h-3 w-2/5 animate-pulse bg-secondary" /></li>
          ))
        : deals.map((d) => (
            <li key={d.id} className="grid grid-cols-[4.25rem_1fr] gap-x-3 px-5 py-2.5 transition-colors hover:bg-[hsl(var(--ledger))]">
              <span className="pt-0.5 text-[12px] tabular-nums text-foreground/55">{shortDay(d.day)}</span>
              <span className="min-w-0">
                {d.path
                  ? <a href={d.path} className="block text-[14.5px] font-semibold leading-snug underline-offset-2 hover:underline">{d.headline}</a>
                  : <span className="block text-[14.5px] font-semibold leading-snug">{d.headline}</span>}
                <span className="mt-0.5 block text-[12.5px] text-foreground/60">
                  <span className="font-semibold text-accent-ink">{TYPE_LABEL[d.type] ?? "Deal"}</span>
                  {d.where && <>, {d.where}</>}
                  {d.quiet && <>, no press release</>}
                </span>
              </span>
            </li>
          ))}
    </ol>
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t-2 border-foreground px-5 py-3 text-[13px]">
      <a href="/deals" className="font-bold underline underline-offset-4 hover:text-accent-ink">Open the full tracker</a>
      {total > 0 && <span className="tabular-nums text-foreground/60">{total.toLocaleString("en-US")} deals, {sponsors.toLocaleString("en-US")} sponsors</span>}
    </div>
  </div>
);

export const Hero = () => {
  const live = useLiveDeals();
  const deals = live.data?.latest?.length ? live.data.latest : live.isLoading ? [] : FALLBACK;
  return (
    <>
      <DealTape deals={live.data?.latest ?? []} />
      <section id="subscribe" className="bg-foreground text-background border-b-2 border-foreground scroll-mt-16">
        <div className="container max-w-6xl mx-auto px-4 py-14 md:py-20">
          <div className="grid lg:grid-cols-[1.02fr_0.98fr] gap-12 lg:gap-14 items-start">
            <div className="lg:pt-4">
              <h1 className="text-[2.6rem] sm:text-5xl lg:text-[3.7rem] font-extrabold tracking-[-0.035em] leading-[1.02] text-balance">
                The private equity newsletter for the lower middle market.
              </h1>
              <p className="font-serif text-lg md:text-[1.35rem] text-background/80 leading-relaxed max-w-xl mt-6">
                The {SITE.focus.ebitdaRange} deals that never get a press release, the sub-$1B funds in market, who moved
                where, and the credit numbers that change your leverage math. Ten minutes, before the open.
              </p>

              <div className="mt-9 max-w-lg bg-background text-foreground p-5 md:p-6 border-2 border-background">
                <p className="font-bold text-lg mb-3">Get tomorrow's issue</p>
                <SubscribeForm source="hero" />
              </div>

              <ul className="mt-7 grid max-w-lg grid-cols-2 gap-x-8 gap-y-2 text-[15px] text-background/75">
                <li>1,500+ sponsors watched nightly</li>
                <li>Weekdays at 6:00am ET</li>
                <li>Edited by a working GP</li>
                <li>Free, one click to leave</li>
              </ul>
            </div>

            <Ledger deals={deals.slice(0, 8)} loading={live.isLoading} week={live.data?.week ?? 0} total={live.data?.total ?? 0} sponsors={live.data?.sponsors ?? 0} />
          </div>
        </div>
      </section>
    </>
  );
};
