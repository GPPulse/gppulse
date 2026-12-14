// Feeds we do not read yet. Each address was seen on the publisher's own feed index, in a web
// search result or in a feed directory on Dec 14, 2026; none is guessed. Most could not be
// fetched from the sprint session, so scrape-rss tries a few each night from the pipeline's own
// network and reports what answered (items, newest date, deal headlines in the last week) in its
// step message. Nothing here is stored: a candidate becomes a source only when someone adds the
// row to rss_feeds after reading that report.

export interface Candidate { name: string; url: string }

export const FEED_CANDIDATES: Candidate[] = [
  // wires
  { name: "Business Wire — Merger/Acquisition", url: "https://feed.businesswire.com/rss/home/?rss=G1QFDERJXkJeEFtRWA==" },
  { name: "PR Newswire — General Business", url: "https://www.prnewswire.com/rss/general-business-latest-news/general-business-latest-news-list.rss" },
  { name: "PR Newswire — Heavy Industry & Manufacturing", url: "https://www.prnewswire.com/rss/heavy-industry-manufacturing-latest-news/heavy-industry-manufacturing-latest-news-list.rss" },
  { name: "PR Newswire — Health", url: "https://www.prnewswire.com/rss/health-latest-news/health-latest-news-list.rss" },
  { name: "PRWeb — all releases", url: "https://www.prweb.com/rss/news-releases-list.rss" },
  { name: "PR.com — Investment", url: "https://www.pr.com/rss/news-by-category/36.xml" },
  { name: "PR.com — Banking & Financial Services", url: "https://www.pr.com/rss/news-by-category/56.xml" },
  { name: "PR.com — Business", url: "https://www.pr.com/rss/news-by-category/24.xml" },
  // private equity and M&A press
  { name: "Private Equity International", url: "https://www.privateequityinternational.com/feed/" },
  { name: "AltAssets (plain address)", url: "https://www.altassets.net/feed" },
  { name: "Private Equity News", url: "https://www.penews.com/rss/?x=1" },
  { name: "DailyAlts", url: "https://dailyalts.com/feed/" },
  { name: "Private Equity Info blog", url: "https://privateequityinfo.com/blog/rss.xml" },
  { name: "American Investment Council", url: "https://www.investmentcouncil.org/content_type/news/feed/" },
  { name: "CVCA (Canada)", url: "https://central.cvca.ca/feed/" },
  { name: "The Healthcare Investor", url: "https://www.thehealthcareinvestor.com/feed/" },
  // advisors, law firms, sponsors
  { name: "FOCUS Investment Banking", url: "https://focusbankers.com/feed/" },
  { name: "PCE Companies", url: "https://www.pcecompanies.com/resources/rss.xml" },
  { name: "Solganick", url: "https://solganick.com/feed/" },
  { name: "Intrepid Investment Bankers", url: "https://intrepidib.com/banker-insights/feed/" },
  { name: "Sun Acquisitions", url: "https://sunacquisitions.com/feed/" },
  { name: "Woodside Capital Partners", url: "https://woodsidecap.com/feed/" },
  { name: "Focus Strategies", url: "https://focus-strategies.com/category/news/feed/" },
  { name: "Nixon Peabody — private equity", url: "https://www.nixonpeabody.com/media_images/rss/privateequity.xml" },
  { name: "Clearlight Partners", url: "https://www.clearlightpartners.com/feed/" },
  { name: "CW Industrial Partners", url: "https://cwindustrials.com/feed/" },
  { name: "American Industrial Partners", url: "https://americanindustrial.com/feed/" },
  { name: "Blackhawk Partners", url: "https://www.blackhawkpartners.com/feed/" },
  { name: "New Harbor Capital", url: "https://blog.newharborcap.com/en/rss.xml" },
  // sector trades that report small-company sales
  { name: "WealthManagement.com", url: "https://www.wealthmanagement.com/rss.xml" },
  { name: "Financial Planning", url: "https://www.financial-planning.com/feed?rss=true" },
  { name: "Accounting Today — articles", url: "https://www.accountingtoday.com/article-feed.rss" },
  { name: "CPA Trendlines", url: "https://cpatrendlines.com/feed/" },
  { name: "Insurance Journal", url: "https://www.insurancejournal.com/rss/news" },
  { name: "ChannelE2E", url: "https://www.channele2e.com/feed/topic/latest" },
  { name: "Lawn & Landscape", url: "https://www.lawnandlandscape.com/rss/" },
  { name: "Total Landscape Care", url: "https://www.totallandscapecare.com/feed" },
  { name: "Trucking Dive", url: "https://www.truckingdive.com/feeds/news/" },
  { name: "Transport Topics", url: "https://www.ttnews.com/rss.xml" },
  { name: "Recycling Product News", url: "https://www.recyclingproductnews.com/rss/industry-news-14.xml" },
  // regional business press
  { name: "WisBusiness", url: "https://www.wisbusiness.com/feed/" },
  { name: "In Business Madison", url: "https://www.ibmadison.com/feed/" },
];

/** Headlines that read like a transaction. Used only to describe a candidate, never to publish. */
export const DEALISH = /\b(acquir\w+|acquisition|buys|bought|merg\w+|recapitaliz\w+|add-on|majority (?:stake|investment)|invests? in|investment in|sold to|sale of|sells|divest\w+|portfolio company|private equity|backed by|-backed)\b/i;

/** The candidates to try tonight: a slice that moves through the list by day, minus addresses already read. */
export function candidatesFor(day: number, perNight: number, known: Iterable<string>, list: Candidate[] = FEED_CANDIDATES): Candidate[] {
  const norm = (u: string) => u.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/\/+$/, "");
  const have = new Set([...known].map(norm));
  const open = list.filter((c) => !have.has(norm(c.url)));
  if (open.length <= perNight) return open;
  const start = ((day % open.length) * perNight) % open.length;
  return Array.from({ length: perNight }, (_, i) => open[(start + i) % open.length]);
}
