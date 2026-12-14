import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Header } from "@/components/landing/Header";
import { Footer } from "@/components/landing/Footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { ROLE_OPTIONS } from "@/lib/site";
import { AD_PLACEMENTS, AD_RULES, AD_WHO } from "../../api/_lib/copy.js";
import { cn } from "@/lib/utils";
import { Check, Loader2 } from "lucide-react";

type Stats = { published: boolean; subscribers?: number; firm_share?: number; open_rate?: number | null; roles?: Record<string, number> };

const INTEREST = [
  { value: "presenting", label: "Presenting partner" },
  { value: "mid", label: "Mid-issue feature" },
  { value: "classified", label: "Classified" },
  { value: "not_sure", label: "Not sure yet" },
];
const BUDGETS = ["Under $1,000", "$1,000–$2,500", "$2,500–$5,000", "$5,000–$10,000", "Over $10,000"];
const roleLabel = (v: string) => ROLE_OPTIONS.find((r) => r.value === v)?.label ?? v;

// A mock of the presenting unit, drawn like the email so a buyer sees exactly what they get.
const UnitMock = () => (
  <div className="border-2 border-foreground bg-background shadow-md max-w-md">
    <div className="px-5 py-3 border-b-2 border-foreground flex items-end justify-between">
      <p className="font-extrabold tracking-tight">The GP Pulse</p>
      <p className="font-mono text-[10px] text-muted-foreground">Issue · weekday 6:00am ET</p>
    </div>
    <div className="px-5 py-4 border-b-2 border-foreground">
      <div className="h-3 w-3/4 bg-foreground/80 mb-2" />
      <div className="h-2 w-full bg-foreground/15 mb-1.5" /><div className="h-2 w-11/12 bg-foreground/15 mb-1.5" /><div className="h-2 w-2/3 bg-foreground/15" />
      <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground mt-2">The Lede</p>
    </div>
    <div className="px-5 py-4 bg-secondary border-b-2 border-foreground">
      <p className="font-mono text-[10px] uppercase tracking-wider font-bold text-muted-foreground mb-2">Presented by Your Firm</p>
      <p className="font-bold leading-snug">Unitranche up to $40M for sponsor-backed companies with $3M+ of EBITDA.</p>
      <p className="text-sm text-muted-foreground leading-relaxed mt-1">Term sheets in five business days. One lender, one document, no syndication risk.</p>
      <span className="inline-block mt-3 bg-foreground text-background text-xs font-bold px-3 py-2 rounded-md">See recent financings →</span>
    </div>
    <div className="px-5 py-4">
      <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground mb-2">Below the Radar</p>
      <div className="h-2 w-full bg-foreground/15 mb-1.5" /><div className="h-2 w-5/6 bg-foreground/15" />
    </div>
  </div>
);

export default function Advertise() {
  const [form, setForm] = useState({ name: "", email: "", company: "", website: "", interest: "not_sure", budget: "", message: "", url2: "" });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { window.scrollTo(0, 0); }, []);

  const stats = useQuery({
    queryKey: ["audience-stats"],
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc("audience_stats");
      if (error) throw error;
      return data as Stats;
    },
    retry: false,
  });
  const s = stats.data?.published ? stats.data : null;
  const roles = s?.roles ? Object.entries(s.roles).sort((a, b) => b[1] - a[1]).slice(0, 5) : [];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    const { data, error } = await supabase.functions.invoke("manage-subscribers", { body: { action: "ad-inquiry", ...form } });
    setBusy(false);
    if (error || data?.error) setErr(data?.error ?? "Something went wrong. Reply to any issue instead.");
    else setDone(data.message);
  };

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="pt-16">
        <section className="py-14 md:py-20 border-b-2 border-foreground">
          <div className="container max-w-5xl mx-auto px-4 grid md:grid-cols-2 gap-10 items-center">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] font-bold mb-3">Advertise</p>
              <h1 className="text-4xl md:text-5xl font-extrabold tracking-tight leading-tight mb-4">Put your firm in front of the people who do lower middle market deals.</h1>
              <p className="font-serif text-muted-foreground leading-relaxed mb-6">The GP Pulse goes to deal teams, independent sponsors, lenders and bankers who work on companies with $2–25M of EBITDA. They open it before the market does, for the deals nobody else has. A small number of labelled placements run in each issue.</p>
              <Button asChild><a href="#book">Get the media kit</a></Button>
            </div>
            <div className="flex md:justify-end"><UnitMock /></div>
          </div>
        </section>

        {s && (
          <section className="border-b-2 border-foreground">
            <div className="container max-w-5xl mx-auto px-4 grid sm:grid-cols-3 divide-y-2 sm:divide-y-0 sm:divide-x-2 divide-foreground">
              <div className="py-6 sm:pr-6"><p className="text-4xl font-extrabold tracking-tight">{s.subscribers?.toLocaleString()}+</p><p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground mt-1">Subscribers</p></div>
              <div className="py-6 sm:px-6"><p className="text-4xl font-extrabold tracking-tight">{s.open_rate ? `${s.open_rate}%` : "n/a"}</p><p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground mt-1">Open rate, last 20 issues</p></div>
              <div className="py-6 sm:pl-6"><p className="text-4xl font-extrabold tracking-tight">{s.firm_share}%</p><p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground mt-1">On a firm email address</p></div>
            </div>
            {roles.length > 0 && (
              <div className="container max-w-5xl mx-auto px-4 py-5 border-t-2 border-foreground">
                <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground mb-2">Who reads it, by the seat they told us</p>
                <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">{roles.map(([r, n]) => <span key={r}><strong>{n}%</strong> {roleLabel(r)}</span>)}</div>
              </div>
            )}
          </section>
        )}

        <section className="py-12 border-b-2 border-foreground">
          <div className="container max-w-5xl mx-auto px-4">
            <h2 className="text-2xl font-extrabold tracking-tight mb-6">Placements</h2>
            <div className="grid md:grid-cols-3 gap-0 border-2 border-foreground divide-y-2 md:divide-y-0 md:divide-x-2 divide-foreground">
              {AD_PLACEMENTS.map((p: { key: string; name: string; where: string; what: string }) => (
                <div key={p.key} className="p-5">
                  <p className="font-bold text-lg">{p.name}</p>
                  <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground mt-1 mb-3">{p.where}</p>
                  <p className="text-sm leading-relaxed">{p.what}</p>
                </div>
              ))}
            </div>
            <div className="grid md:grid-cols-2 gap-10 mt-10">
              <div>
                <h3 className="font-mono text-[11px] uppercase tracking-[0.14em] font-bold mb-3">Who it works for</h3>
                <ul className="space-y-2 text-sm">{AD_WHO.map((w: string) => <li key={w} className="flex gap-2"><Check className="h-4 w-4 mt-0.5 shrink-0" />{w}</li>)}</ul>
              </div>
              <div>
                <h3 className="font-mono text-[11px] uppercase tracking-[0.14em] font-bold mb-3">The rules</h3>
                <ul className="space-y-2 text-sm">{AD_RULES.map((w: string) => <li key={w} className="flex gap-2"><span className="font-mono text-xs mt-0.5 shrink-0">—</span>{w}</li>)}</ul>
              </div>
            </div>
          </div>
        </section>

        <section id="book" className="py-12 md:py-16">
          <div className="container max-w-2xl mx-auto px-4">
            <h2 className="text-3xl font-extrabold tracking-tight mb-2">Get the media kit and open dates.</h2>
            <p className="font-serif text-muted-foreground mb-8">Tell us who you are and what you want readers to do. You'll hear back within one business day.</p>
            {done ? (
              <div className="border-2 border-foreground p-8 bg-secondary flex items-start gap-3"><Check className="h-5 w-5 mt-0.5 shrink-0" /><p className="font-bold">{done}</p></div>
            ) : (
              <form onSubmit={submit} className="border-2 border-foreground p-6 md:p-8 space-y-5">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div><Label htmlFor="ad-name" className="font-mono text-[11px] uppercase tracking-wider">Your name</Label><Input id="ad-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1 border-2 border-foreground" maxLength={100} /></div>
                  <div><Label htmlFor="ad-email" className="font-mono text-[11px] uppercase tracking-wider">Work email</Label><Input id="ad-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="mt-1 border-2 border-foreground" /></div>
                  <div><Label htmlFor="ad-company" className="font-mono text-[11px] uppercase tracking-wider">Firm</Label><Input id="ad-company" required value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} className="mt-1 border-2 border-foreground" maxLength={120} /></div>
                  <div><Label htmlFor="ad-site" className="font-mono text-[11px] uppercase tracking-wider">Website</Label><Input id="ad-site" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="https://" className="mt-1 border-2 border-foreground" maxLength={200} /></div>
                </div>
                <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.url2} onChange={(e) => setForm({ ...form, url2: e.target.value })} className="hidden" />
                <div>
                  <Label className="font-mono text-[11px] uppercase tracking-wider">Placement</Label>
                  <div className="flex flex-wrap gap-2 mt-2">
                    {INTEREST.map((k) => (
                      <button key={k.value} type="button" onClick={() => setForm({ ...form, interest: k.value })} className={cn("text-xs px-3 py-1.5 border-2 border-foreground transition-colors", form.interest === k.value ? "bg-foreground text-background" : "hover:bg-secondary")}>{k.label}</button>
                    ))}
                  </div>
                </div>
                <div>
                  <Label className="font-mono text-[11px] uppercase tracking-wider">Budget for a first run <span className="normal-case text-muted-foreground font-normal">(optional)</span></Label>
                  <select value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} className="mt-1 w-full h-10 border-2 border-foreground bg-background px-3 text-sm">
                    <option value="">Pick one</option>
                    {BUDGETS.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </div>
                <div><Label htmlFor="ad-msg" className="font-mono text-[11px] uppercase tracking-wider">What do you want readers to do?</Label><Textarea id="ad-msg" rows={4} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} placeholder="Send us deals under $40M of debt. Register for our March conference. Try the data room." className="mt-1 border-2 border-foreground" maxLength={2000} /></div>
                {err && <p className="text-sm text-destructive">{err}</p>}
                <Button type="submit" disabled={busy || !form.email || form.company.trim().length < 2}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send"}</Button>
              </form>
            )}
          </div>
        </section>
        <Footer />
      </main>
    </div>
  );
}
