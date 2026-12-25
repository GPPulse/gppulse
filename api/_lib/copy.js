// Landing-page copy that is printed twice: by the React components, and by the server in the
// page's HTML so search engines and AI assistants can read it. One copy, so they cannot drift.

// The letter is unsigned. Nothing here names who edits it.
export const EDITOR_BIO = "The GP Pulse is edited by a working lower middle market investor. The letter is unsigned, so the coverage stands on the deals and not on who wrote it. The editor's firm and its live processes are excluded from coverage.";

export const FAQS = [
  {
    q: "What is The GP Pulse?",
    a: "A free email briefing on lower middle market private equity, sent weekday mornings at 6:00am ET. Each issue has a short opinion from the editor, the deals we found that never got a press release, announced deals with only the figures that were disclosed, sub-$1B funds in market, and promotions and people moves.",
  },
  {
    q: "What counts as lower middle market here?",
    a: "Companies with roughly $2–25M of EBITDA, deals under $500M in total price, and funds under $1B, in the US and Canada. Larger deals and mega-cap sponsors are filtered out before the draft is written.",
  },
  {
    q: "Where do the deals come from?",
    a: "Software reads the websites of more than 1,500 sponsors, plus bankers, law firms and lenders, every night, along with the wires, trade press, local press and SEC filings. An editor checks each deal before it prints, and anything we cannot stand behind is left out.",
  },
  {
    q: "Is it free?",
    a: "Yes. The daily issue is free and will stay free. If we ever add a paid product it'll be something separate, like the deal database or the quarterly multiples report, and current subscribers will hear first.",
  },
  {
    q: "How is this different from PE Hub, Axios Pro Rata or PitchBook?",
    a: "Those are good at the whole market. This is only the lower middle market. Mega-cap firms are filtered out by rule, fund coverage stops at $1B, and every deal figure is disclosed or marked undisclosed. The Lede is an opinion from a working GP, not a wire summary.",
  },
  {
    q: "Who writes it?",
    a: "A working lower middle market private equity investor edits it. The letter is unsigned. Software does the gathering overnight; a person writes the Lede and picks what makes the cut.",
  },
  {
    q: "Can I send you a deal, a process, or a tip?",
    a: "Please. Reply to any issue or use the tip form at /tip. Everything is off the record and attributed by role only unless you say otherwise. If you're a banker with a process launching, \"On the market\" is read by exactly the buyers you want.",
  },
  {
    q: "What's the conflict-of-interest policy?",
    a: "The editor is a partner at an active PE firm. The newsletter doesn't cover deals or processes that firm is party to while they're live, and coverage is never for sale. Advertising is labelled, boxed apart from the reporting and booked separately; an advertiser gets no say in what is covered. Nothing here is investment advice.",
  },
];

export const PRINCIPLES = [
  {
    n: "01",
    title: "Lower middle market only. By rule, not by vibe.",
    body: "Apollo, Blackstone, KKR and the rest of the mega-cap list are filtered out before a human ever sees the draft. If a fund is over $1B or a deal is a $4B take-private, it isn't in here. Your competitors are, and so are the firms you'll be bidding against next quarter.",
  },
  {
    n: "02",
    title: "If we print a multiple, someone disclosed it.",
    body: "No estimated EBITDA, no inferred EV, no \"sources say roughly 9x.\" The Deal tracker shows the figures that were actually released and says \"undisclosed\" when they weren't. You've seen enough made-up comps.",
  },
  {
    n: "03",
    title: "Written by someone who's sat on your side of the table.",
    body: `The editor is a partner at a lower middle market firm. The Lede is a point of view, tagged with how much conviction is behind it. When the material is thin, it says so instead of manufacturing significance.`,
  },
  {
    n: "04",
    title: "Reply, and a person reads it.",
    body: "Processes you're seeing, a lender quote worth repeating, a hire we missed. The best replies become the \"On the market\" and \"Overheard\" sections, attributed by role, never by name.",
  },
];

// Page titles as they appear in search results and browser tabs. Used by the server (api/_lib/pages.js)
// and by the app when you move between pages (src/components/SeoSync.tsx).
export const TITLES = {
  "/": "The GP Pulse: Lower Middle Market Private Equity Newsletter",
  "/best-private-equity-newsletters": "Best Private Equity Newsletters in 2027, Compared | The GP Pulse",
  "/about": "About The GP Pulse: Who Writes It and How It's Made",
  "/archive": "Archive: Every Issue of The GP Pulse",
  "/deals": "Lower Middle Market PE Deal Tracker | The GP Pulse",
  "/deals/roundups": "Lower Middle Market Deals by Week, Sector and State | The GP Pulse",
  "/sample": "Sample Issue | The GP Pulse",
  "/sponsors": "Most Active Lower Middle Market PE Sponsors | The GP Pulse",
  "/comps": "LMM Private Equity Comps: Disclosed EV/EBITDA Multiples | The GP Pulse",
  "/funds": "Sub-$1B Private Equity Fund Tracker | The GP Pulse",
  "/people-moves": "Private Equity People Moves and Promotions | The GP Pulse",
  "/pricing": "Lower Middle Market Loan Pricing: First-Lien Spreads | The GP Pulse",
  "/deal-stats": "The GP Pulse Index: Weekly LMM Deal Stats | The GP Pulse",
  "/tip": "Send a Tip | The GP Pulse",
  "/advertise": "Advertise in The GP Pulse: Reach Lower Middle Market PE | The GP Pulse",
  "/referrals": "Referral Program | The GP Pulse",
  "/privacy": "Privacy | The GP Pulse",
};

// /advertise. Printed by the React page and by the server, like the FAQ.
export const AD_PLACEMENTS = [
  { key: "presenting", name: "Presenting partner", where: "Directly under the Lede, above the first deal", what: "Your name on the day's issue: logo, a headline, up to 60 words and one button. One partner a day." },
  { key: "mid", name: "Mid-issue feature", where: "After the Deal Tracker", what: "A boxed unit readers reach after the deals: headline, up to 80 words and one button. One a day." },
  { key: "classified", name: "Classifieds", where: "Near the foot of the issue", what: "One line and a link: a mandate, a fund administrator, a search, an event. Three a day at most." },
];
export const AD_WHO = [
  "Lenders and credit funds financing sub-$25M EBITDA buyouts",
  "Investment banks and M&A advisors with processes to fill",
  "Fund administrators, law firms, QoE and diligence providers",
  "Data, software and recruiting firms that sell to deal teams",
];
export const AD_RULES = [
  "Every placement is labelled. Nothing paid is written to look like reporting.",
  "Advertisers have no say in coverage, and coverage of an advertiser is not softened.",
  "One presenting partner a day, so you are not one logo among six.",
  "You get a report after the run: issues, delivered, opens and clicks. Counts only; reader data is never shared.",
];

// /best-private-equity-newsletters. A plain comparison: what each letter is for, and who should read it.
// Keep each line to what the publisher itself says it is. No prices (they change), no rankings by taste.
export const GUIDE_UPDATED = "2026-12-24";
export const NEWSLETTER_GUIDE = [
  { name: "The GP Pulse", url: "https://thegppulse.com/", who: "The GP Pulse", cadence: "Weekdays, 6:00am ET", cost: "Free", focus: "Lower middle market buyouts in the US and Canada: deals under $500M, funds under $1B.",
    best: "Deal teams, independent sponsors, lenders and bankers who work on $2–25M EBITDA companies and want the deals the trade press does not carry, with terms only where they were disclosed." },
  { name: "Axios Pro Rata", url: "https://www.axios.com/newsletters/axios-pro-rata", who: "Axios", cadence: "Weekdays", cost: "Free", focus: "Venture capital, private equity and M&A across the whole market.",
    best: "Anyone who wants one fast daily read on the largest deals and the politics around them." },
  { name: "PE Hub Wire", url: "https://www.pehub.com/", who: "PEI Group", cadence: "Weekdays", cost: "Free letter; site by subscription", focus: "North American private equity deal news, with a middle market lean.",
    best: "Deal professionals who want announced transactions and interviews with sponsors." },
  { name: "PitchBook News", url: "https://pitchbook.com/news", who: "PitchBook", cadence: "Daily and weekly editions", cost: "Free letter", focus: "Private equity, venture capital and M&A, built on PitchBook's data.",
    best: "Readers who want charts and market-wide statistics alongside the headlines." },
  { name: "WSJ Pro Private Equity", url: "https://www.wsj.com/pro/private-equity", who: "The Wall Street Journal", cadence: "Weekdays", cost: "Subscription", focus: "Reported news on large funds, fundraising and firm strategy.",
    best: "Readers who follow the large firms and want original reporting." },
  { name: "Private Equity International", url: "https://www.privateequityinternational.com/", who: "PEI Group", cadence: "Daily", cost: "Subscription", focus: "Fundraising, limited partners and firm management, worldwide.",
    best: "Investor relations teams, LPs and fund managers who track fundraising." },
  { name: "Buyouts", url: "https://www.buyoutsinsider.com/", who: "PEI Group", cadence: "Daily", cost: "Subscription", focus: "North American buyout funds: fundraising, LP commitments and secondaries.",
    best: "GPs in market and the LPs who back them." },
  { name: "Fortune Term Sheet", url: "https://fortune.com/newsletters/termsheet/", who: "Fortune", cadence: "Weekdays", cost: "Free", focus: "Deals across venture capital and private equity, with a venture lean.",
    best: "Generalists who want the day's venture and buyout headlines in one place." },
  { name: "Middle Market Growth", url: "https://middlemarketgrowth.org/", who: "Association for Corporate Growth", cadence: "Weekly", cost: "Free", focus: "Middle market M&A and private equity, including a weekly deal roundup.",
    best: "ACG members and advisors who want a weekly summary of mid-market activity." },
];
export const GUIDE_FAQS = [
  { q: "What is the best private equity newsletter?", a: "It depends on the size of deal you work on. For the largest deals and market-wide news, Axios Pro Rata and PitchBook News are the common daily reads. For fundraising and LP news, Private Equity International and Buyouts. For lower middle market deals (companies with $2–25M of EBITDA), The GP Pulse covers that part of the market only, every weekday, free." },
  { q: "Which private equity newsletters are free?", a: "The GP Pulse, Axios Pro Rata, Fortune Term Sheet, PitchBook's news letters, the PE Hub Wire and Middle Market Growth can all be read free by email. WSJ Pro Private Equity, Private Equity International and Buyouts are subscription products." },
  { q: "Is there a newsletter just for lower middle market private equity?", a: "Yes. The GP Pulse covers only the lower middle market in the US and Canada: deals under $500M in total price and funds under $1B. Large-cap sponsors are left out by rule." },
  { q: "How many private equity newsletters should I read?", a: "Most deal professionals keep one market-wide daily and one that matches their deal size or role. More than three and none of them get read." },
];
