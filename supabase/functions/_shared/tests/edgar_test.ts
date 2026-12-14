import { indexUrl, parseFormIndex, pooled, recentWeekdays } from "../edgar.ts";

const eq = (a: unknown, b: unknown, msg: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };

// The layout of EDGAR's daily form index. Issuers and numbers are made up.
const IDX = `Description:           Daily Index of EDGAR Dissemination Feed by Form Type
Last Data Received:    Dec 11, 2026
Comments:              webmaster@sec.gov
Anonymous FTP:         ftp://ftp.sec.gov/edgar/



Form Type   Company Name                                                  CIK         Date Filed  File Name
---------------------------------------------------------------------------------------------------------------------------------------------
10-Q             Example Industries Inc                                        1000001     20261211    edgar/data/1000001/0001000001-26-000091.txt
D                Example Capital Partners IV, L.P.                             1900001     20261211    edgar/data/1900001/0001900001-26-000004.txt
D                Northgate Example Co-Invest  2 LLC                            1900002     20261211    edgar/data/1900002/0001900002-26-000001.txt
D/A              Example Growth Fund II LP                                     1900003     20261211    edgar/data/1900003/0000950170-26-123456.txt
D/A              Example Growth Fund II LP                                     1900003     20261211    edgar/data/1900003/0000950170-26-123456.txt
DEF 14A          Example Bancorp                                               1000002     20261211    edgar/data/1000002/0001000002-26-000010.txt
SC 13D/A         Example Holdings LLC                                          1000003     20261211    edgar/data/1000003/0001000003-26-000002.txt
`;

Deno.test("daily index: Form D and D/A only, once each, with the filing's own address", () => {
  const got = parseFormIndex(IDX);
  eq(got.map((e) => [e.form, e.company, e.cik, e.filed, e.accession]), [
    ["D", "Example Capital Partners IV, L.P.", "1900001", "2026-12-11", "0001900001-26-000004"],
    ["D", "Northgate Example Co-Invest  2 LLC", "1900002", "2026-12-11", "0001900002-26-000001"],
    ["D/A", "Example Growth Fund II LP", "1900003", "2026-12-11", "0000950170-26-123456"],
  ], "entries");
  eq(got[2].link, "https://www.sec.gov/Archives/edgar/data/1900003/000095017026123456/0000950170-26-123456-index.htm", "link");
  // scrape-form-d reads the accession and the CIK back out of the link
  eq([got[0].link.match(/(\d{10}-\d{2}-\d{6})/)?.[1], got[0].link.match(/\/data\/(\d+)\//)?.[1]], ["0001900001-26-000004", "1900001"], "round trip");
  eq(parseFormIndex(IDX, ["10-Q"]).map((e) => e.company), ["Example Industries Inc"], "other forms on request");
  eq(parseFormIndex("<html>Access denied</html>"), [], "an error page holds no filings");
  eq(parseFormIndex(IDX.replace(/20261211/g, "2026-12-11"))[0].filed, "2026-12-11", "dashed dates read the same");
});

Deno.test("index address: year, quarter, day", () => {
  eq(indexUrl(new Date(Date.UTC(2026, 11, 11))), "https://www.sec.gov/Archives/edgar/daily-index/2026/QTR4/form.20261211.idx", "December");
  eq(indexUrl(new Date(Date.UTC(2027, 0, 4))), "https://www.sec.gov/Archives/edgar/daily-index/2027/QTR1/form.20270104.idx", "January");
  eq(indexUrl(new Date(Date.UTC(2026, 5, 30))), "https://www.sec.gov/Archives/edgar/daily-index/2026/QTR2/form.20260630.idx", "June");
});

Deno.test("recent weekdays: New York's calendar, weekends skipped, newest first", () => {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  // 03:00 UTC Tuesday is still Monday evening in New York
  eq(recentWeekdays(new Date("2026-12-15T03:00:00Z"), 4).map(day), ["2026-12-14", "2026-12-11", "2026-12-10", "2026-12-09"], "Monday night");
  eq(recentWeekdays(new Date("2026-12-13T18:00:00Z"), 2).map(day), ["2026-12-11", "2026-12-10"], "a Sunday starts at Friday");
});

Deno.test("pool: order kept, never more than the limit at once, starts spaced", async () => {
  let running = 0, most = 0;
  const gaps: number[] = [];
  const out = await pooled([1, 2, 3, 4, 5, 6, 7], 3, 130, async (n) => {
    running++; most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 3));
    running--;
    return n * 10;
  }, (ms) => { gaps.push(ms); return Promise.resolve(); });
  eq(out, [10, 20, 30, 40, 50, 60, 70], "results in order");
  eq(most <= 3, true, "limit");
  eq(gaps, [130, 130, 130, 130, 130, 130, 130], "a gap after every start");
  eq(await pooled([], 4, 130, (n: number) => Promise.resolve(n)), [], "nothing to do");
});
