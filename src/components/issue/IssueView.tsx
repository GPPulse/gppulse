import {
  Article,
  DealRow,
  EditorItem,
  FundRow,
  MarketQuote,
  NewsletterContentV2,
  PartnerUnit,
  RadarItem,
  Scoreboard,
} from "@/lib/newsletter-content";
import { cn } from "@/lib/utils";
import { dealGroups, fundLedger, LedgerEntry, peopleByFirm, publisher, quoteCells, rundown } from "../../../supabase/functions/_shared/layout";

// Web rendering of an issue. Same order and the same lines as the email: both take the rundown,
// the deal ledger, the fund ledger and the people table from _shared/layout.ts, so what the
// archive shows is what landed in the inbox. A section with nothing in it is not printed.

interface IssueViewProps {
  content: NewsletterContentV2;
  issueNumber: number;
  date: Date;
  className?: string;
  compact?: boolean;
  /** The issue's id, so partner clicks from the archive page are counted against it. */
  issueId?: string;
}

const Label = ({ children, sub }: { children: React.ReactNode; sub?: string }) => (
  <div className="border-t-2 border-foreground pt-2.5 mb-4 flex items-baseline gap-3">
    <span className="font-mono text-[11px] font-bold uppercase tracking-[0.14em]">{children}</span>
    {sub && <span className="text-[11px] text-muted-foreground">{sub}</span>}
  </div>
);

// Several small sections under one heading, each keeping its own name as a small label inside.
// A part that is alone runs under its own name. Same rule as the email (grouped() in email.ts).
interface Part { name: string; sub?: string; body: React.ReactNode }
const SubLabel = ({ name, sub }: { name: string; sub?: string }) => (
  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground mb-1.5">
    {name}{sub && <span className="normal-case tracking-normal font-normal"> &nbsp;{sub}</span>}
  </p>
);
function Grouped({ heading, parts }: { heading: string; parts: (Part | null)[] }) {
  const list = parts.filter((p): p is Part => Boolean(p));
  if (!list.length) return null;
  if (list.length === 1) return <section className="px-5 md:px-8"><Label sub={list[0].sub}>{list[0].name}</Label>{list[0].body}</section>;
  return (
    <section className="px-5 md:px-8">
      <Label>{heading}</Label>
      {list.map((p) => <div key={p.name} className="mt-5 first:mt-0"><SubLabel name={p.name} sub={p.sub} />{p.body}</div>)}
    </section>
  );
}

const Ext = ({ href, children, className }: { href?: string | null; children: React.ReactNode; className?: string }) =>
  href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cn("font-bold border-b border-foreground hover:bg-foreground hover:text-background transition-colors", className)}>
      {children}
    </a>
  ) : (
    <span className={cn("font-bold", className)}>{children}</span>
  );

const Take = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="mt-2 pl-3 border-l-[3px] border-accent-ink">
    <span className="block font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-accent-ink">{label}</span>
    <p className="text-sm leading-relaxed">{children}</p>
  </div>
);

const File = ({ lines }: { lines?: string[] }) =>
  lines?.length ? (
    <div className="mt-2 bg-secondary px-2.5 py-1.5">
      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground">The file</span>
      {lines.map((l, i) => <p key={i} className="text-[12.5px] leading-snug text-foreground/80 mt-0.5">{l}</p>)}
    </div>
  ) : null;

function BelowRadar({ items }: { items?: RadarItem[] }) {
  if (!items?.length) return null;
  return (
    <section className="px-5 md:px-8">
      <Label sub="deals you won't read anywhere else">Below the radar</Label>
      <div className="divide-y divide-border/40">
        {items.map((r, i) => {
          const take = (r as RadarItem & { take?: string }).take;
          return (
            <div key={i} className="py-3.5 first:pt-0">
              <p className="text-[15.5px] leading-snug font-medium">{r.headline}</p>
              {r.body && <p className="text-sm text-foreground/80 leading-relaxed mt-1">{r.body}</p>}
              {take && <Take label="Our read">{take}</Take>}
              <File lines={r.file} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function PlatformWatch({ sb }: { sb?: Scoreboard | null }) {
  const rows = sb?.platforms ?? [];
  if (!rows.length) return null;
  return (
    <div className="mt-5">
      <SubLabel name={`Add-ons by platform, last ${sb!.window_days} days`} />
      <ul className="divide-y divide-border/40 text-[13px]">
        {rows.map((p, i) => <li key={i} className="flex justify-between gap-3 py-1"><span>{p.platform} <span className="text-muted-foreground">{p.sponsor}</span></span><span className="font-bold">{p.n}</span></li>)}
      </ul>
    </div>
  );
}

function ScoreboardView({ sb, weekly }: { sb?: Scoreboard | null; weekly?: boolean }) {
  // Weekdays: the platform table runs at the foot of Deals instead.
  if (!sb || !weekly) return null;
  const platforms = { title: "Add-ons by platform", rows: (sb.platforms ?? []).map((p) => ({ k: <>{p.platform} <span className="text-muted-foreground">{p.sponsor}</span></>, v: p.n as React.ReactNode })) };
  // Weekdays carry the platform count only; the full tables run on Friday.
  const cols: { title: string; rows: { k: React.ReactNode; v: React.ReactNode }[] }[] = (weekly ? [
    { title: "Busiest sponsors", rows: (sb.sponsors ?? []).map((s) => ({ k: s.sponsor, v: s.n })) },
    { title: "Advisors by closings", rows: (sb.banks ?? []).map((b) => ({ k: b.name, v: b.n })) },
    platforms,
    { title: "Sector pace: week against 4-week average", rows: (sb.sectors ?? []).filter((s) => s.this_week || s.weekly_avg).map((s) => ({ k: s.sector, v: <><b>{s.this_week}</b> / {s.weekly_avg}</> })) },
  ] : [platforms]).filter((c) => c.rows.length);
  if (!cols.length) return null;
  return (
    <section className="px-5 md:px-8">
      <Label sub={`last ${sb.window_days} days`}>{weekly ? "The scoreboard" : "Platform watch"}</Label>
      <div className={cn("grid grid-cols-1 gap-x-6 gap-y-4", weekly && "sm:grid-cols-2")}>
        {cols.map((c) => (
          <div key={c.title}>
            <p className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground mb-1">{c.title}</p>
            <ul className="divide-y divide-border/40 text-[13px]">
              {c.rows.map((r, i) => <li key={i} className="flex justify-between gap-3 py-1"><span>{r.k}</span><span className="font-bold">{r.v}</span></li>)}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

// The index strip: one or two lines of small type, not a row of boxes.
function Ticker({ quotes }: { quotes: MarketQuote[] }) {
  const cells = quoteCells(quotes);
  if (!cells.length) return null;
  return (
    <p className="border-t border-border/60 border-b-2 border-b-foreground bg-secondary px-4 py-2 text-center text-xs leading-relaxed">
      {cells.map((q) => (
        <span key={q.name} className="inline-block whitespace-nowrap mx-2">
          <span className="text-muted-foreground">{q.name}</span> <b>{q.price}</b>{" "}
          <span className={q.flat ? "text-muted-foreground" : q.up ? "text-accent-ink" : "text-destructive"}>{q.delta}</span>
        </span>
      ))}
    </p>
  );
}

function Rundown({ content }: { content: NewsletterContentV2 }) {
  const lines = rundown(content as never);
  if (!lines.length) return null;
  return (
    <section className="px-5 md:px-8">
      <p className="font-mono text-[11px] font-bold uppercase tracking-[0.14em] mb-1.5">{content.edition === "weekly" ? "This week" : "The rundown"}</p>
      {lines.map((l, i) => <p key={i} className={cn("text-sm leading-snug mt-1", i === 0 && "font-bold")}>{l}</p>)}
    </section>
  );
}

function storiesPart(items: Article[], name: string, takeLabel = "Why it matters"): Part | null {
  if (!items?.length) return null;
  return { name, body: (
      <div className="divide-y divide-border/40">
        {items.map((a, i) => (
          <div key={a.id ?? i} className="py-2.5 first:pt-0">
            <p className="text-[14.5px] leading-snug"><Ext href={a.source_url}>{a.title}</Ext></p>
            {a.summary && <p className="text-[13px] text-foreground/80 leading-relaxed mt-1">{a.summary}</p>}
            {a.why_it_matters && <p className="text-[13px] text-foreground/80 leading-relaxed mt-1"><b className="text-foreground">{takeLabel}:</b> {a.why_it_matters}</p>}
          </div>
        ))}
      </div>
  ) };
}

// One deal: the line (buyer, target, what it does), the data line under it, a take if the desk wrote one.
function Entry({ x }: { x: LedgerEntry }) {
  return (
    <div>
      <p className="text-[15px] leading-snug">
        {x.buyer ? <><strong>{x.buyer}</strong>{x.via && <> <span className="text-muted-foreground">via</span> {x.via}</>} </> : x.via ? <><strong>{x.via}</strong> </> : null}
        {x.verb} <Ext href={x.deal.source_url}>{x.target}</Ext>
        {x.desc && <span className="text-foreground/80">, {x.desc}</span>}
      </p>
      <p className="text-xs text-muted-foreground mt-0.5"><b className="text-foreground">{x.type}</b>{x.data.map((d, i) => <span key={i}> · {d}</span>)}</p>
      {x.deal.story?.brief && /^\/deals\/[a-z0-9-]+$/.test(x.deal.story.path ?? "") ? (
        <p className="text-[13px] text-foreground/80 leading-relaxed mt-1">{x.deal.story.brief} <a href={x.deal.story.path} className="font-bold underline text-foreground">Read the full story</a></p>
      ) : x.note && <p className="text-[13px] text-foreground/80 leading-relaxed mt-1">{x.note}</p>}
      {x.take && <p className="text-[13px] text-foreground/80 leading-relaxed mt-1"><b className="text-foreground">Our read:</b> {x.take}</p>}
      <File lines={x.file} />
    </div>
  );
}

function Deals({ deals, weekly, sb }: { deals: DealRow[]; weekly?: boolean; sb?: Scoreboard | null }) {
  const groups = dealGroups(deals as never, weekly);
  if (!groups.length) return null;
  const n = groups.reduce((s, g) => s + g.count, 0);
  return (
    <section className="px-5 md:px-8">
      <Label sub={`${n} ${weekly ? "this week" : "today"}`}>Deals</Label>
      {groups.map((g) => (
        <div key={g.key} className="mt-4 first:mt-0">
          <p className="text-[13px] mb-1"><b>{g.label}</b> <span className="text-muted-foreground">{g.count}{g.detail ? ` · ${g.detail}` : ""}</span></p>
          <div className="divide-y divide-border/40">
            {g.blocks.flatMap((b, bi) => b.kind === "sponsor"
              ? [(
                <div key={`s-${bi}`} className="py-2.5">
                  <p className="text-[15px] leading-snug"><strong>{b.heading}</strong> <span className="text-xs text-muted-foreground">· {b.entries.length} add-ons</span></p>
                  <div className="border-l-2 border-border pl-3 mt-1.5 space-y-2">{b.entries.map((x, i) => <Entry key={i} x={x} />)}</div>
                </div>
              )]
              : b.entries.map((x, i) => (
                <div key={`${bi}-${i}`} className="py-2.5">
                  {b.kind === "sector" && i === 0 && <p className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground mb-1">{b.heading}</p>}
                  <Entry x={x} />
                </div>
              )))}
          </div>
        </div>
      ))}
      {!weekly && <PlatformWatch sb={sb} />}
    </section>
  );
}

function fundsPart(funds: FundRow[]): Part | null {
  const ledger = fundLedger(funds as never);
  if (!ledger.length) return null;
  return { name: "Fund closes", sub: "raised against target", body: (
      <table className="w-full text-sm">
        <tbody className="divide-y divide-border/40">
          {ledger.map((f, i) => (
            <tr key={i}>
              <td className="py-2 pr-3 align-top">
                {f.firm ? <><strong>{f.firm}</strong> <Ext href={f.fund.source_url} className="font-normal">{f.name}</Ext></> : <Ext href={f.fund.source_url}>{f.name}</Ext>}
                {f.sub && <p className="text-xs text-muted-foreground mt-0.5">{f.sub}</p>}
              </td>
              <td className="py-2 text-right align-top whitespace-nowrap">
                {f.amount && <p><b>{f.amount}</b>{f.against && <span className="text-xs text-muted-foreground"> {f.against}</span>}</p>}
                <p className="text-xs text-muted-foreground">{[f.status, f.over].filter(Boolean).join(" · ")}</p>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
  ) };
}

function peoplePart(items: Article[]): Part | null {
  const groups = peopleByFirm(items as never);
  if (!groups.length) return null;
  const move = (m: { text: string; url: string | null }, i: number) => <p key={i}>{m.url ? <a href={m.url} target="_blank" rel="noopener noreferrer" className="underline">{m.text}</a> : m.text}</p>;
  return { name: "People", body: (
      <table className="w-full text-[13.5px] leading-snug">
        <tbody className="divide-y divide-border/40">
          {groups.map((g, i) => g.firm
            ? <tr key={i}><td className="py-2 pr-3 align-top font-bold w-[38%]">{g.firm}</td><td className="py-2 align-top space-y-1">{g.moves.map(move)}</td></tr>
            : <tr key={i}><td colSpan={2} className="py-2 space-y-1">{g.moves.map(move)}</td></tr>)}
        </tbody>
      </table>
  ) };
}

function itemsPart(items: EditorItem[], name: string, sub?: string, boxed?: boolean): Part | null {
  if (!items?.length) return null;
  return { name, sub, body: (
      <div className={cn(boxed ? "space-y-2" : "divide-y divide-border/40")}>
        {items.map((it) => (
          <div key={it.id} className={cn("text-sm leading-relaxed", boxed ? "bg-secondary border border-border/60 px-3.5 py-2.5" : "py-2")}>
            <p><Ext href={it.url}>{it.headline}</Ext></p>
            {it.body && <p className="text-foreground/80 mt-0.5">{it.body}</p>}
            {it.attribution && <p className="font-mono text-[10px] text-muted-foreground mt-1">{it.attribution}</p>}
          </div>
        ))}
      </div>
  ) };
}

// Paid placements, shown on the archive page as they ran in the email. Links go through /go so
// the click is counted (as a web click).
const go = (u: PartnerUnit, issueId?: string) => `/go/${u.id}?${issueId ? `n=${issueId}&` : ""}s=web`;

function Partner({ units, placement, issueId }: { units?: PartnerUnit[]; placement: "presenting" | "mid"; issueId?: string }) {
  const u = (units ?? []).find((x) => x.placement === placement);
  if (!u) return null;
  return (
    <aside className="mx-5 md:mx-8 bg-secondary px-5 py-4" aria-label="Paid placement">
      <p className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground mb-2">{placement === "presenting" ? "Presented by" : "A word from our partner"} {u.advertiser}</p>
      {u.logo_url && <img src={u.logo_url} alt={u.advertiser} className="h-7 w-auto mb-2" loading="lazy" />}
      {u.headline && <p className="font-bold text-[17px] leading-snug">{u.headline}</p>}
      <p className="text-sm leading-relaxed text-foreground/80 mt-1">{u.body}</p>
      <a href={go(u, issueId)} target="_blank" rel="sponsored noopener" className="inline-block mt-3 bg-foreground text-background text-xs font-bold px-3 py-2 rounded-md">{u.cta_text || "Learn more"} →</a>
    </aside>
  );
}

function Classifieds({ units, issueId }: { units?: PartnerUnit[]; issueId?: string }) {
  const list = (units ?? []).filter((x) => x.placement === "classified");
  if (!list.length) return null;
  return (
    <section className="px-5 md:px-8" aria-label="Paid classifieds">
      <Label sub="paid">Classifieds</Label>
      {list.map((u) => (
        <p key={u.id} className="text-sm leading-relaxed mt-1.5"><a href={go(u, issueId)} target="_blank" rel="sponsored noopener" className="font-bold underline">{u.headline || u.advertiser}</a>: {u.body}</p>
      ))}
    </section>
  );
}

export function IssueView({ content: c, issueNumber, date, className, compact, issueId }: IssueViewProps) {
  const dateStr = date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const weekly = c.edition === "weekly";
  return (
    <article className={cn("border-2 border-foreground bg-background shadow-md", className)}>
      <header className="px-5 md:px-8 pt-5 pb-4 flex items-end justify-between gap-4">
        <div>
          <p className="font-serif text-2xl md:text-[28px] font-bold leading-none">The GP Pulse</p>
          {weekly && <p className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground mt-1.5">Week in review</p>}
        </div>
        <p className="text-xs text-muted-foreground text-right leading-relaxed">{dateStr}<br />No. {issueNumber}</p>
      </header>

      <Ticker quotes={c.market_data} />

      <div className={cn("space-y-7 py-5", compact && "space-y-5 py-4")}>
        <Rundown content={c} />
        {c.editors_note && (
          <section className="px-5 md:px-8">
            <Label>The Lede</Label>
            <h2 className="font-serif text-2xl md:text-[26px] font-bold leading-tight mb-3">{c.editors_note.headline}</h2>
            <div className="space-y-3">
              {c.editors_note.paragraphs.map((p, i) => (
                <p key={i} className="font-serif text-[16.5px] leading-relaxed">{p}</p>
              ))}
            </div>
          </section>
        )}
        <Partner units={c.partners} placement="presenting" issueId={issueId} />
        <BelowRadar items={c.below_radar} />
        <Deals deals={c.deal_tracker} weekly={weekly} sb={c.scoreboard} />
        <Partner units={c.partners} placement="mid" issueId={issueId} />
        <Grouped heading="Funds and people" parts={[fundsPart(c.fund_tracker), peoplePart(c.people_moves)]} />
        <ScoreboardView sb={c.scoreboard} weekly={weekly} />
        <Grouped heading="Elsewhere" parts={[
          itemsPart(c.on_the_market, "On the market", "processes we're hearing about", true),
          storiesPart(c.top_headlines, "Headlines"),
          storiesPart(c.market_pulse, "Macro & credit", "For the LMM"),
          itemsPart(c.overheard, "Overheard"),
          itemsPart(c.jobs, "Jobs", "open seats in the LMM"),
        ]} />
        {(c.weekend_reads ?? []).length > 0 && (
          <section className="px-5 md:px-8">
            <Label sub="the week's best long reads, picked by the desk">Weekend reading</Label>
            <ol className="divide-y divide-border/40">
              {(c.weekend_reads ?? []).map((r, i) => (
                <li key={r.url} className="py-4 first:pt-0">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground mb-1">{String(i + 1).padStart(2, "0")} · {r.publisher}{r.minutes ? ` · ${r.minutes} min` : ""}</p>
                  <p className="text-base leading-snug font-semibold"><Ext href={r.url}>{r.title}</Ext></p>
                  <p className="font-serif text-[15px] leading-relaxed mt-1.5">{r.note}</p>
                </li>
              ))}
            </ol>
          </section>
        )}
        {c.the_read && (
          <section className="px-5 md:px-8">
            <Label sub="one piece worth your time">The read</Label>
            <div className="border-2 border-foreground p-4 md:p-5">
              <p className="text-base leading-snug"><Ext href={c.the_read.url}>{c.the_read.title}</Ext></p>
              <p className="font-mono text-[10px] text-muted-foreground mt-1">{publisher(c.the_read.source)}</p>
              <p className="font-serif text-[15px] leading-relaxed mt-3">{c.the_read.take}</p>
            </div>
          </section>
        )}
        <Classifieds units={c.partners} issueId={issueId} />

        <section className="px-5 md:px-8">
          <div className="border-t-2 border-foreground pt-3.5 space-y-2.5 text-sm leading-relaxed">
            {c.closing_line && <p className="font-serif text-[15px]">{c.closing_line}</p>}
            <p><b>Forward this to a colleague.</b> They can <a href="/#subscribe" className="font-bold underline">subscribe free</a>.</p>
            {!(c.weekend_reads ?? []).length && <p><b>Closed a deal?</b> Sponsors, bankers and lenders: send us your closing and it runs in the ledger. No release needed. Use <a href="/tip?kind=closing" className="font-bold underline">thegppulse.com/tip</a>.</p>}
          </div>
        </section>
      </div>
    </article>
  );
}

