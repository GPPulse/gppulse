import { useLiveDeals } from "@/hooks/useLiveDeals";

// Every table the newsletter is built on is public. Plain links: several of these are server-rendered pages.
const TABLES: { href: string; name: string; what: string }[] = [
  { href: "/deals", name: "Deal tracker", what: "Every deal we have covered: sponsor, target, sector, state, and the terms that were disclosed." },
  { href: "/sponsors", name: "Most active sponsors", what: "Who is actually closing deals, ranked from the tracker." },
  { href: "/comps", name: "Comps", what: "Disclosed EV/EBITDA multiples by sector and size. No estimates." },
  { href: "/pricing", name: "Loan pricing", what: "Spreads on new first-lien loans, read from lender filings." },
  { href: "/funds", name: "Fund tracker", what: "Sub-$1B funds in market, at first close and at final close." },
  { href: "/people-moves", name: "People", what: "Promotions and moves, Senior Associate to Partner." },
  { href: "/deals/roundups", name: "Roundups", what: "The same deals by week, month, sector and state." },
  { href: "/best-private-equity-newsletters", name: "PE newsletters compared", what: "What each of the main private equity letters covers, and who it suits." },
];

export const DataIndex = () => {
  const { data } = useLiveDeals();
  return (
    <section className="py-16 md:py-24 border-b-2 border-foreground">
      <div className="container max-w-5xl mx-auto px-4">
        <div className="grid lg:grid-cols-[280px_1fr] gap-10 lg:gap-16">
          <div>
            <h2 className="text-3xl md:text-4xl font-extrabold tracking-tight leading-tight">The email is the front page. The data is all here.</h2>
            <p className="font-serif text-muted-foreground mt-4 leading-relaxed">
              {data?.total
                ? `${data.total.toLocaleString("en-US")} deals from ${data.sponsors.toLocaleString("en-US")} sponsors so far, open to anyone. Subscribers get each one the morning it is found.`
                : "Every table is open to anyone. Subscribers get each deal the morning it is found."}
            </p>
          </div>
          <ul className="grid sm:grid-cols-2 border-t-2 border-foreground">
            {TABLES.map((t) => (
              <li key={t.href} className="border-b border-foreground/20 sm:odd:border-r sm:odd:pr-6 sm:even:pl-6">
                <a href={t.href} className="group block py-5">
                  <span className="text-lg font-bold underline-offset-4 group-hover:underline group-hover:text-accent-ink">{t.name}</span>
                  <span className="mt-1 block text-[15px] leading-relaxed text-foreground/75">{t.what}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
};
