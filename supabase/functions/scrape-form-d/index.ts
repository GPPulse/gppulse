import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getStaff, isInternalCall, unauthorized } from "../_shared/auth.ts";
import { CONFIG } from "../_shared/config.ts";
import { indexUrl, parseFormIndex, pooled, recentWeekdays } from "../_shared/edgar.ts";
import { buildIndex, matchFiling, parseFormD, signalFor, type FilingMatch, type FirmIndex, type ParsedFiling, type WatchFirm } from "../_shared/filings.ts";

// SEC Form D → fund tracker. Every private fund raising capital under Reg D files a Form D
// (and D/A amendments as it closes). We read EDGAR's "current filings" feed, pull each
// filing's structured XML, keep Private Equity funds under $1B, and upsert into `funds`
// plus an article so the issue can mention it. This surfaces LMM fund launches and closes
// weeks before a press release, and catches the ones that never issue one.
//
// Filings matcher: every filing read is also compared with the sponsors on the watchlist, by the
// issuer's name and by the people named on it (_shared/filings.ts). A sponsor's co-invest
// vehicle or SPV usually names the deal it holds and is filed within days of closing, release
// or no release. Those go to the Editor's Desk as unconfirmed signals; nothing here publishes.
// `{ rematch: true }` works through filings stored before the matcher existed, a batch a call.
//
// EDGAR asks for a descriptive User-Agent with contact info and ≤10 req/s.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-pipeline-secret",
};
const CONTACT = CONFIG.replyTo;
const UA = `TheGPPulse/1.0 (newsletter; ${CONTACT})`;
// The current-filings feed holds the 200 newest; the daily index (below) adds every filing of the
// last few business days. 400 a night at eight requests a second is about a minute.
const MAX_FILINGS = Number(Deno.env.get("FORM_D_MAX_FILINGS") ?? 400);
const INDEX_DAYS = Number(Deno.env.get("FORM_D_INDEX_DAYS") ?? 4);
const BUDGET_MS = Number(Deno.env.get("FORM_D_BUDGET_MS") ?? 95000);   // filings not reached by then are read tomorrow
const CHUNK = 40;
const FUND_CAP_MILLIONS = 1000;

const pick = (xml: string, tag: string): string | null => {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1].trim() : null;
};
const num = (s: string | null): number | null => {
  if (!s) return null;
  const n = Number(s.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function edgar(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/xml, text/xml, application/atom+xml, text/html" } });
    if (!r.ok) { console.warn(`[form-d] ${r.status} ${url}`); return null; }
    return await r.text();
  } catch (e) {
    console.warn(`[form-d] fetch failed ${url}: ${String(e).slice(0, 80)}`);
    return null;
  }
}

/** "Blue Point Capital Partners IV, L.P." → firm "Blue Point Capital Partners", fund "Fund IV", number 4 */
function splitIssuer(name: string): { firm: string; fund: string; number: number | null } {
  const roman: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12, XIII: 13, XIV: 14, XV: 15 };
  let clean = name.replace(/,?\s*(L\.?P\.?|LLC|L\.L\.C\.|Ltd\.?|Limited|Inc\.?|SCSp|S\.C\.A\.)\s*$/i, "").replace(/\(.*?\)/g, "").replace(/\s+/g, " ").trim();
  // trailing numeral, optionally with a parallel-vehicle suffix: "IV", "IV-A", "2", "III (Parallel)"
  const m = clean.match(/\b(X{0,2}(?:IX|IV|V?I{1,3}|V|X)|\d{1,2})(?:\s*-\s*[A-Z]|\s*[A-Z])?\s*$/);
  let number: number | null = null;
  let stem = clean;
  if (m) {
    number = roman[m[1]] ?? (Number(m[1]) || null);
    stem = clean.slice(0, m.index).trim().replace(/[,\-]+$/, "").trim();
  }
  // Drop generic trailing fund words from the firm name
  const firm = stem.replace(/\s+(?:(?:Growth|Investment|Opportunit(?:y|ies)|Buyout|Private Equity|Equity|Co-?Invest(?:ment)?|Parallel|Feeder|Master)\s+)*(?:Fund|Investors|Partners Fund|Vehicle)\s*$/i, "").trim() || stem || clean;
  const fund = number ? `Fund ${m![1]}${(m![0].match(/-?\s*([A-Z])\s*$/)?.[1] && !roman[m![1].slice(-1)] ? "" : "")}` : clean;
  return { firm, fund, number };
}

// "Private Equity Fund" is self-reported on Form D: SPVs, co-invest vehicles, feeders, real estate and
// retail-platform series all tick it. Keep committed-capital buyout/growth vehicles under the cap only.
const NOISE = /\b(SPV|Series of|a series|Note Issuer|Realty|Real Estate|REIT|Co-?Invest(?:ment|ors)?|Feeder|Master|Access|Equitybee|AngelList|Forge|Secondary|Credit|Lending|Debt|Infrastructure|Royalt|Blocker|Aggregator|Employee|GP|General Partner|Carry|Management|Advisors)\b/i;
function evaluate(issuer: string, fundType: string | null, state: string, country: string, total: number | null, _sold: number | null, indefinite: boolean): boolean {
  const isPE = (fundType ?? "").toLowerCase().includes("private equity");
  const isUS = !country || /united states/i.test(country) || /^[A-Z]{2}$/.test(state);
  const underCap = indefinite || total === null || total / 1e6 <= FUND_CAP_MILLIONS;
  const bigEnough = indefinite || (total !== null && total / 1e6 >= 25);
  return isPE && isUS && underCap && bigEnough && !NOISE.test(issuer);
}

// deno-lint-ignore no-explicit-any
type Db = any;

/** The watchlist sponsors, with the people on each one's team page where team watch has read it. */
async function loadIndex(supabase: Db): Promise<FirmIndex> {
  const firms: WatchFirm[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("pe_firm_sources").select("id, name, headquarters, team_members").eq("watchlist", true).eq("is_active", true).order("id").range(from, from + 999);
    if (error) { console.warn(`[form-d] watchlist not loaded: ${error.message}`); break; }
    for (const r of data ?? []) firms.push({ id: r.id, name: r.name, headquarters: r.headquarters, team: Array.isArray(r.team_members) ? r.team_members.map((m: { name?: string }) => String(m?.name ?? "")).filter(Boolean) : [] });
    if ((data ?? []).length < 1000) break;
  }
  return buildIndex(firms);
}

const matchColumns = (m: FilingMatch | null) => ({
  matched_firm_id: m?.firmId ?? null, matched_firm: m?.firm ?? null, match_basis: m?.basis ?? null, match_confidence: m?.confidence ?? null,
  signal_kind: m?.kind ?? null, deal_name: m?.dealName ?? null, matched_at: new Date().toISOString(),
});

/** File a deal signal on the Editor's Desk, once per headline. Returns true when a new note was filed. */
async function fileSignal(supabase: Db, f: ParsedFiling, m: FilingMatch, filingUrl: string): Promise<boolean> {
  // A vehicle past the size this newsletter covers is somebody else's story.
  if ((f.total ?? f.sold ?? 0) / 1e6 > 500) return false;
  const sig = signalFor(f, m, filingUrl);
  if (!sig) return false;
  const { data: dup } = await supabase.from("editor_items").select("id").eq("headline", sig.headline).limit(1);
  if ((dup ?? []).length) return false;
  const { error } = await supabase.from("editor_items").insert({ kind: "overheard", headline: sig.headline, body: sig.body, url: sig.url, attribution: "GP Pulse filings watch", status: "submitted" });
  if (error) { console.warn(`[form-d] signal not filed: ${error.message}`); return false; }
  return true;
}

serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  if (!isInternalCall(req) && !(await getStaff(req, supabase))) return unauthorized(corsHeaders);

  const body = await req.json().catch(() => ({}));
  try {
    if (body.reprocess) {
      // Re-score filings we already stored (after a filter change) without touching EDGAR.
      const { data: rows } = await supabase.from("sec_form_d").select("*").order("filed_at", { ascending: false }).limit(2000);
      let kept = 0;
      for (const r of rows ?? []) {
        const total = r.total_offering ? Number(r.total_offering) : null, sold = r.amount_sold ? Number(r.amount_sold) : null;
        if (!evaluate(r.issuer ?? "", r.fund_type, r.state ?? "", "", total, sold, total === null)) continue;
        kept++;
        const { firm, fund, number } = splitIssuer(r.issuer ?? "");
        const totalM = total ? Math.round(total / 1e6) : null, soldM = sold ? Math.round(sold / 1e6) : null;
        const status = soldM && totalM && soldM >= totalM ? "final_close" : soldM ? "first_close" : "launched";
        const filingUrl = `https://www.sec.gov/Archives/edgar/data/${r.cik}/${r.accession}-index.htm`;
        const summary = `Form D${r.is_amendment ? " amendment" : ""}: ${soldM !== null ? `$${soldM}M sold` : "no sales yet"}${totalM ? ` of $${totalM}M offering` : " (indefinite offering)"}.`;
        const { data: existing } = await supabase.from("funds").select("id").eq("firm", firm).eq("fund_name", fund).maybeSingle();
        const row = { firm, fund_name: fund, fund_number: number, status, strategy: "Private equity (per Form D)", target_millions: totalM, raised_millions: soldM, headquarters: r.state || null, summary, source: "SEC Form D", source_url: filingUrl, announced_on: String(r.filed_at ?? new Date().toISOString()).slice(0, 10), hidden: false };
        if (existing) await supabase.from("funds").update(row).eq("id", existing.id); else await supabase.from("funds").insert(row);
      }
      return new Response(JSON.stringify({ message: `Re-evaluated ${(rows ?? []).length} stored filings, ${kept} kept visible` }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    if (body.rematch) {
      // Filings stored before the matcher existed hold no related persons. Re-read each one's XML,
      // newest first, and match it. Signals are only filed for the last 30 days: an older vehicle
      // is not news. A filing whose XML cannot be read is marked so it is not tried forever.
      const limit = Math.min(Math.max(Number(body.limit) || 100, 1), 250);
      const index = await loadIndex(supabase);
      const { data: rows, error } = await supabase.from("sec_form_d").select("accession, cik, issuer, url, filed_at").is("related_persons", null).order("filed_at", { ascending: false }).limit(limit);
      if (error) throw new Error(/related_persons/.test(error.message) ? "migration 20261208150000_filings_matcher has not been applied" : error.message);
      const recent = Date.now() - 30 * 864e5;
      let read = 0, matched = 0, signals = 0;
      const sample: string[] = [];
      for (const r of rows ?? []) {
        const xml = r.url ? await edgar(r.url) : null;
        await sleep(120);
        if (!xml) { await supabase.from("sec_form_d").update({ related_persons: [], matched_at: new Date().toISOString() }).eq("accession", r.accession); continue; }
        read++;
        const f = { ...parseFormD(xml, r.issuer ?? ""), filedAt: r.filed_at };
        const m = matchFiling(f, index);
        await supabase.from("sec_form_d").update({ related_persons: f.related, first_sale: f.firstSale, ...matchColumns(m) }).eq("accession", r.accession);
        if (!m) continue;
        matched++;
        sample.push(`${m.firm} ← ${f.issuer} [${m.kind}${m.dealName ? `: ${m.dealName}` : ""}]`);
        if (new Date(r.filed_at ?? 0).getTime() >= recent && await fileSignal(supabase, f, m, `https://www.sec.gov/Archives/edgar/data/${r.cik}/${r.accession}-index.htm`)) signals++;
      }
      const { count: remaining } = await supabase.from("sec_form_d").select("accession", { count: "exact", head: true }).is("related_persons", null);
      return new Response(JSON.stringify({ message: `Filings matcher: ${read} stored filings re-read, ${matched} matched to a watchlist sponsor, ${signals} deal signals filed, ${remaining ?? "?"} still to do`, read, matched, signals, remaining: remaining ?? null, done: (remaining ?? 0) === 0, sample: sample.slice(0, 20) }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Current Form D filings (includes D/A amendments). Two pages = up to 200 filings.
    const entries: { title: string; link: string; updated: string }[] = [];
    for (const start of [0, 100]) {
      const atom = await edgar(`https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=D&count=100&start=${start}&output=atom`);
      if (!atom) break;
      for (const b of atom.match(/<entry[\s>][\s\S]*?<\/entry>/gi) ?? []) {
        const title = pick(b, "title") ?? "";
        const link = b.match(/<link[^>]*href=["']([^"']+)["']/i)?.[1] ?? "";
        const updated = pick(b, "updated") ?? "";
        if (/^D(\/A)?\s+-/i.test(title) && link) entries.push({ title, link, updated });
      }
      await sleep(150);
      if (entries.length >= MAX_FILINGS) break;
    }

    // The daily form index: every Form D of the last few business days, not only the newest 200.
    // A day whose index is not out yet (today, until late evening Eastern) or a market holiday
    // answers 403 or 404 and is skipped; the feed above still covers the newest filings.
    const startedAt = Date.now();
    const inFeed = new Set(entries.map((e) => e.link.match(/(\d{10}-\d{2}-\d{6})/)?.[1]).filter(Boolean));
    let fromIndex = 0, indexDays = 0;
    for (const day of recentWeekdays(new Date(), INDEX_DAYS)) {
      const idx = await edgar(indexUrl(day));
      await sleep(150);
      if (!idx) continue;
      indexDays++;
      for (const f of parseFormIndex(idx)) {
        if (inFeed.has(f.accession)) continue;
        inFeed.add(f.accession);
        fromIndex++;
        entries.push({ title: `${f.form} - ${f.company} (${f.cik.padStart(10, "0")}) (Filer)`, link: f.link, updated: `${f.filed}T12:00:00Z` });
      }
    }

    // Skip accessions we've already seen
    const accessionOf = (link: string) => link.match(/(\d{10}-\d{2}-\d{6})/)?.[1] ?? null;
    const accs = entries.map((e) => accessionOf(e.link)).filter(Boolean) as string[];
    const seenSet = new Set<string>();
    for (let i = 0; i < accs.length; i += 150) {
      const { data: seen } = await supabase.from("sec_form_d").select("accession").in("accession", accs.slice(i, i + 150));
      for (const s of seen ?? []) seenSet.add((s as { accession: string }).accession);
    }

    let checked = 0, peFunds = 0, inserted = 0, updated = 0, matched = 0, signals = 0, left = 0;
    const found: string[] = [], matches: string[] = [];
    const index = await loadIndex(supabase);

    const folderOf = (e: { link: string }) => {
      const acc = accessionOf(e.link), cik = e.link.match(/\/data\/(\d+)\//)?.[1];
      return acc && cik ? { acc, cik, folder: `https://www.sec.gov/Archives/edgar/data/${cik}/${acc.replace(/-/g, "")}` } : null;
    };
    const todo = entries.filter((e) => { const f = folderOf(e); return f && !seenSet.has(f.acc); });
    const tonight = todo.slice(0, MAX_FILINGS);
    left = todo.length - tonight.length;

    for (let at = 0; at < tonight.length; at += CHUNK) {
      if (Date.now() - startedAt > BUDGET_MS) { left += tonight.length - at; break; }
      const chunk = tonight.slice(at, at + CHUNK);
      // Four at a time, 130ms apart: under EDGAR's ten requests a second.
      const xmls = await pooled(chunk, 4, 130, (e) => edgar(`${folderOf(e)!.folder}/primary_doc.xml`));
      for (let k = 0; k < chunk.length; k++) {
      const e = chunk[k];
      const { acc, cik, folder } = folderOf(e)!;
      const xml = xmls[k];
      checked++;
      if (!xml) continue;

      const filing = { ...parseFormD(xml, e.title.replace(/^D(\/A)?\s+-\s+/i, "").replace(/\s*\(\d+\).*$/, "")), filedAt: e.updated || new Date().toISOString() };
      const { issuer, fundType, industry, total, sold, indefinite, firstSale, state, country } = filing;
      const isAmendment = Boolean(filing.isAmendment);
      const related = filing.related.slice(0, 4);
      const filingUrl = `https://www.sec.gov/Archives/edgar/data/${cik}/${acc}-index.htm`;
      const match = matchFiling(filing, index);

      // Record every filing we inspected so we never re-fetch it
      const seenRow = { accession: acc, cik, issuer, fund_type: fundType, industry_group: industry, is_amendment: isAmendment, total_offering: total, amount_sold: sold, state, filed_at: filing.filedAt, url: `${folder}/primary_doc.xml` };
      const { error: seenErr } = await supabase.from("sec_form_d").insert({ ...seenRow, related_persons: filing.related, first_sale: firstSale, ...matchColumns(match) });
      // Until migration 20261208150000_filings_matcher is applied the match columns do not exist.
      // The filing is still recorded, so it is not fetched again, and signals are still filed.
      if (seenErr && /related_persons|first_sale|matched_|match_|signal_kind|deal_name|schema cache/i.test(seenErr.message)) await supabase.from("sec_form_d").insert(seenRow);

      if (match) {
        matched++;
        matches.push(`${match.firm} ← ${issuer} [${match.kind}${match.dealName ? `: ${match.dealName}` : ""}]`);
        if (await fileSignal(supabase, filing, match, filingUrl)) signals++;
      }

      if (!evaluate(issuer, fundType, state, country, total, sold, indefinite)) continue;
      peFunds++;

      const { firm, fund, number } = splitIssuer(issuer);
      const totalM = total ? Math.round(total / 1e6) : null;
      const soldM = sold ? Math.round(sold / 1e6) : null;
      const status: "launched" | "first_close" | "final_close" = soldM && totalM && soldM >= totalM ? "final_close" : soldM ? "first_close" : "launched";
      const summary = `Form D${isAmendment ? " amendment" : ""}: ${soldM !== null ? `$${soldM}M sold` : "no sales yet"}${totalM ? ` of $${totalM}M offering` : indefinite ? " (indefinite offering)" : ""}${firstSale ? `, first sale ${firstSale}` : ""}${related.length ? `. Related persons: ${related.join(", ")}` : ""}.`;
      // Upsert the fund row (firm + fund_name unique). Amendments update amounts and status.
      const { data: existing } = await supabase.from("funds").select("id, raised_millions, status").eq("firm", firm).eq("fund_name", fund).maybeSingle();
      if (existing) {
        await supabase.from("funds").update({ raised_millions: soldM ?? existing.raised_millions, target_millions: totalM, status, summary, source: "SEC Form D", source_url: filingUrl, headquarters: state || null, hidden: false }).eq("id", existing.id);
        updated++;
      } else {
        await supabase.from("funds").insert({ firm, fund_name: fund, fund_number: number, status, strategy: "Private equity (per Form D)", target_millions: totalM, raised_millions: soldM, headquarters: state || null, summary, source: "SEC Form D", source_url: filingUrl, announced_on: (e.updated || new Date().toISOString()).slice(0, 10), hidden: false });
        inserted++;
      }
      // An article so the issue's fund tracker and the Lede can see it (only when there's real money moving)
      if (soldM && soldM >= 10) {
        const title = `${firm} ${isAmendment ? "reports" : "files"} ${fund}: $${soldM}M${totalM ? ` of $${totalM}M` : ""} raised (Form D)`;
        await supabase.from("articles").upsert({ title, summary, category: "fund_tracker", source: "SEC Form D", source_url: filingUrl, fund_size_relevant: true, relevance_score: match ? 80 : 70, watchlist_firm: match?.firm ?? null, published_at: e.updated || null, scraped_at: new Date().toISOString() }, { onConflict: "source_url", ignoreDuplicates: true });
      }
      found.push(`${firm} — ${fund}: ${soldM ?? 0}/${totalM ?? "?"}M`);
    }
    }

    return new Response(JSON.stringify({ message: `Form D: ${checked} filings checked, ${peFunds} PE funds under $1B, ${inserted} new, ${updated} updated; ${matched} matched to a watchlist sponsor, ${signals} deal signals filed; daily index: ${fromIndex} more from ${indexDays} day(s)${left ? `, ${left} left for the next run` : ""}`, checked, from_index: fromIndex, index_days: indexDays, left, pe_funds: peFunds, inserted, updated, matched, signals, sample: found.slice(0, 15), matches: matches.slice(0, 20) }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("scrape-form-d", error);
    return new Response(JSON.stringify({ error: String(error) }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
