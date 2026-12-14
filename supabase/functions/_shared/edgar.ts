// EDGAR's daily form index: every filing the SEC accepted on one business day, one line each.
// scrape-form-d used to read only the "current filings" feed, which holds the 200 newest Form Ds;
// on a busy day more than 200 are filed between two nightly runs and the rest were never seen.
// The daily index is complete, so reading the last few business days closes that gap.
//
//   https://www.sec.gov/Archives/edgar/daily-index/2026/QTR4/form.20261211.idx
//
// Fixed-width text, sorted by form type, after a dashed rule:
//   Form Type   Company Name                 CIK         Date Filed  File Name
//   D           Example Fund IV, L.P.        1234567     20261211    edgar/data/1234567/0001234567-26-000004.txt
// No imports, so the tests need no network.

export interface IndexEntry {
  form: string;
  company: string;
  cik: string;
  /** YYYY-MM-DD */
  filed: string;
  /** 0001234567-26-000004 */
  accession: string;
  /** The filing's index page, in the same shape the current-filings feed links to. */
  link: string;
}

const LINE = /^(\S+(?: \S+)*?)\s{2,}(.+?)\s{2,}(\d{1,10})\s+(\d{8}|\d{4}-\d{2}-\d{2})\s+(edgar\/data\/\d+\/(\d{10}-\d{2}-\d{6})\.txt)\s*$/;

/** The lines of a form index whose form type is one of `forms` (exact match: "D" does not match "DEF 14A"). */
export function parseFormIndex(text: string, forms: string[] = ["D", "D/A"]): IndexEntry[] {
  const want = new Set(forms.map((f) => f.toUpperCase()));
  const out: IndexEntry[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(LINE);
    if (!m || !want.has(m[1].toUpperCase())) continue;
    const [, form, company, cikRaw, date, , accession] = m;
    if (seen.has(accession)) continue;
    seen.add(accession);
    const cik = String(Number(cikRaw));
    const filed = date.includes("-") ? date : `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
    out.push({ form: form.toUpperCase(), company: company.trim(), cik, filed, accession, link: `https://www.sec.gov/Archives/edgar/data/${cik}/${accession.replace(/-/g, "")}/${accession}-index.htm` });
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The daily form index for a calendar day (the day's UTC date parts are used as given). */
export function indexUrl(day: Date): string {
  const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1;
  return `https://www.sec.gov/Archives/edgar/daily-index/${y}/QTR${Math.ceil(m / 3)}/form.${y}${pad(m)}${pad(day.getUTCDate())}.idx`;
}

/**
 * The last `n` weekdays up to and including today in New York, newest first, as UTC-midnight dates.
 * Today's index is not published until late evening Eastern and market holidays have none; the
 * caller treats a missing file as nothing to read.
 */
export function recentWeekdays(now: Date, n: number): Date[] {
  // Eastern time is UTC-5 or UTC-4; five hours is close enough to pick the calendar day.
  const et = new Date(now.getTime() - 5 * 3600000);
  const out: Date[] = [];
  for (let d = new Date(Date.UTC(et.getUTCFullYear(), et.getUTCMonth(), et.getUTCDate())); out.length < n; d = new Date(d.getTime() - 86400000)) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(d);
  }
  return out;
}

/**
 * Runs `job` over `items`, at most `limit` at a time, starting no two jobs closer than `gapMs`.
 * EDGAR allows ten requests a second; four at a time 130ms apart stays under eight.
 * Results come back in the order of `items`.
 */
export async function pooled<T, R>(items: T[], limit: number, gapMs: number, job: (item: T, i: number) => Promise<R>, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0, gate: Promise<void> = Promise.resolve();
  const worker = async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      // Each start waits for the one before it, then holds the gate for the gap.
      const turn = gate;
      let release!: () => void;
      gate = new Promise<void>((r) => { release = r; });
      await turn;
      sleep(gapMs).then(release);
      results[i] = await job(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}
