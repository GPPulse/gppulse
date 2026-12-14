import { useEffect, useMemo } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Header } from "@/components/landing/Header";
import { Footer } from "@/components/landing/Footer";
import { SubscribeForm } from "@/components/landing/SubscribeForm";
import { supabase } from "@/integrations/supabase/client";
import { Skeleton } from "@/components/ui/skeleton";
import { DEAL_TYPE_LABEL, fmtMillions } from "@/lib/newsletter-content";
import { LeagueDeal, rankSponsors, sponsorSlug } from "@/lib/league";
import { SITE } from "@/lib/site";

type Row = LeagueDeal & { duplicate_of?: string | null; date_known?: boolean | null; hq_state?: string | null };
const day = (d: Row) => {
  if (!d.announced_on || d.date_known === false) return "n/d";
  const [y, m, dd] = d.announced_on.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, dd).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

// One firm's deals from the tracker. The server prints the same table into the page's HTML
// (api/_lib/pages.js, firmPage), so search engines read it without running this.
export default function SponsorFirm() {
  const { slug = "" } = useParams();
  const deals = useQuery({
    queryKey: ["league-deals"],
    queryFn: async () => {
      const { data, error } = await supabase.from("deals").select("*").eq("hidden", false).order("announced_on", { ascending: false }).limit(2000);
      if (error) throw error;
      return data as unknown as LeagueDeal[];
    },
  });
  const line = useMemo(() => rankSponsors(((deals.data ?? []) as Row[]).filter((d) => !d.duplicate_of)).find((l) => sponsorSlug(l.sponsor) === slug) ?? null, [deals.data, slug]);
  useEffect(() => { if (line) document.title = `${line.sponsor} acquisitions and portfolio activity | ${SITE.name}`; }, [line]);

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="pt-16">
        <section className="py-14 md:py-16 border-b-2 border-foreground">
          <div className="container max-w-5xl mx-auto px-4">
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] font-bold mb-3"><Link to="/sponsors" className="underline">Sponsors</Link></p>
            {deals.isLoading ? <Skeleton className="h-12 w-2/3" /> : line ? (
              <>
                <h1 className="text-4xl md:text-5xl font-extrabold tracking-tight leading-tight mb-4">{line.sponsor}</h1>
                <p className="font-serif text-muted-foreground max-w-2xl leading-relaxed">Every deal by {line.sponsor} in our tracker, including the ones that never got a press release. Counts are deals we found, not every deal the firm has done.</p>
              </>
            ) : (
              <>
                <h1 className="text-4xl font-extrabold tracking-tight mb-4">No deals on file for that firm.</h1>
                <p className="font-serif text-muted-foreground">It may be spelled differently in the <Link to="/sponsors" className="underline">sponsor table</Link>.</p>
              </>
            )}
          </div>
        </section>
        {line && (
          <section className="py-10">
            <div className="container max-w-5xl mx-auto px-4">
              <div className="grid grid-cols-2 sm:grid-cols-5 border-2 border-foreground divide-x-2 divide-foreground mb-6">
                {[["Deals", line.deals.length], ["Platforms", line.platforms], ["Add-ons", line.addOns], ["Exits", line.exits], ["No release", line.quiet]].map(([l, v]) => (
                  <div key={l as string} className="p-4"><p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{l}</p><p className="text-3xl font-extrabold tracking-tight leading-none mt-2">{v}</p></div>
                ))}
              </div>
              <div className="border-2 border-foreground overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b-2 border-foreground bg-secondary font-mono text-[10px] uppercase tracking-wider text-left"><th className="p-3">Date</th><th className="p-3">Type</th><th className="p-3">Company</th><th className="p-3">Sector</th><th className="p-3">State</th><th className="p-3 text-right">EV</th></tr></thead>
                  <tbody className="divide-y divide-border/40">
                    {(line.deals as Row[]).map((d) => (
                      <tr key={d.id}>
                        <td className="p-3 font-mono text-xs text-muted-foreground whitespace-nowrap">{day(d)}</td>
                        <td className="p-3 font-mono text-xs">{DEAL_TYPE_LABEL[d.deal_type] ?? "Deal"}</td>
                        <td className="p-3">{d.source_url && !d.below_radar ? <a href={d.source_url} target="_blank" rel="noopener noreferrer" className="font-bold border-b border-foreground">{d.target}</a> : <span className="font-bold">{d.target}</span>}{d.platform ? <span className="text-muted-foreground"> · add-on to {d.platform}</span> : null}{d.below_radar ? <span className="font-mono text-[10px] uppercase tracking-wider ml-2 border border-foreground px-1">no release</span> : null}</td>
                        <td className="p-3 font-mono text-xs text-muted-foreground">{d.sector ?? ""}</td>
                        <td className="p-3 font-mono text-xs text-muted-foreground">{d.hq_state ?? ""}</td>
                        <td className="p-3 text-right font-mono text-xs">{fmtMillions(d.enterprise_value_millions)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-12 border-2 border-foreground p-8 bg-secondary grid lg:grid-cols-[1fr_380px] gap-6 items-center">
                <div>
                  <h2 className="text-2xl font-bold">Get the next {line.sponsor} deal the morning we find it.</h2>
                  <p className="font-serif text-muted-foreground mt-1">Free, weekdays at 6am ET. Follow a firm and get a note when it does a deal.</p>
                </div>
                <SubscribeForm source="firm-page" />
              </div>
            </div>
          </section>
        )}
        <Footer />
      </main>
    </div>
  );
}
