// Deal stories: the full write-up of a deal that lives on its own page of the site, and the
// short version of it that runs in the email with a link to the page.
//
// Pure functions, no I/O, so they are unit tested (tests/stories_test.ts) and shared by the
// edit-desk function (which writes the stories) and the email (which prints the short version).
//
// The takes and the Lede are held to a few dozen words, which is why they read clipped. A story
// has room to be reported: what was bought, from whom, on what terms, what the company is, who
// the buyer is and what else it owns. The rules below keep it to what the reporting packet
// states. A sentence carrying a figure, a name or a quotation the packet does not hold is taken
// out before anything is saved.

import type { StoryRef } from "./content.ts";
import { jargon, ungrounded } from "./desk.ts";
import { tidy } from "./lint.ts";

export interface Story {
  headline: string;
  /** One sentence under the headline. */
  dek: string | null;
  paragraphs: string[];
  /** The email's version: two or three sentences that stand on their own. */
  brief: string;
}

export type { StoryRef };

// ---------------------------------------------------------------------------
// Address: must match dealPath() in api/_lib/tracker.js (tested in src/test/stories.test.ts).
// ---------------------------------------------------------------------------
const slugify = (s: string) => s.toLowerCase().replace(/&/g, " and ").normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const splitSponsors = (s: string) => s.split(/\s*;\s*|\s+and\s+(?=[A-Z])|\s*\/\s*/).map((x) => x.replace(/\s*\(.*?\)\s*$/, "").trim()).filter((x) => x.length > 1);

/** "/deals/bertram-capital-management-barnhart-bolt-special-fasteners-5930d864", or null without a usable id. */
export function storyPath(d: { id?: string | null; sponsor?: string | null; target?: string | null }): string | null {
  const id = String(d.id ?? "").slice(0, 8).toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(id) || !d.sponsor || !d.target) return null;
  const names = splitSponsors(d.sponsor);
  const buyers = (names.length ? names : [d.sponsor]).join(" and ");
  return `/deals/${slugify(`${buyers} ${d.target}`).slice(0, 70).replace(/-+$/, "") || "deal"}-${id}`;
}

// ---------------------------------------------------------------------------
// The brief the writer is given
// ---------------------------------------------------------------------------
export const STORY_WORDS = { min: 110, lo: 220, hi: 480 };
export const BRIEF_WORDS = { lo: 35, hi: 65 };
export const QUOTE_MAX_WORDS = 28;

/**
 * How a story is written. Deliberately not the house style used for takes: that one is a list
 * of things to avoid, written for two-sentence items. This describes a news story.
 */
export function storySystem(o: { quiet: boolean; lead: boolean }): string {
  return `You are a deals reporter writing a news story for The GP Pulse, a daily for people who buy, sell and finance companies with $2 million to $25 million of EBITDA. Your readers are partners and principals at private-equity firms, lenders and bankers. They read The Wall Street Journal's deal coverage and expect the same from you: a plain account of what happened, in the order of what matters most, with every claim something you can stand behind.

You have a reporting packet on one deal. It holds what is known: the announcement where there is one, facts a researcher confirmed, and the buyer's earlier deals. Write the story from the packet and nothing else.

HOW THE STORY IS BUILT
1. The first paragraph is one sentence, 35 words at most. It says who is buying what, from whom when that is known, and the price when the packet has one. Identify each company by what it is the first time it appears: "the Odessa, Texas, distributor of industrial fasteners", "a Toronto private-equity firm". Lead with the buyer the reader would recognize. For an add-on, that is the platform, with its owner named in the same sentence.
2. The second paragraph says why this deal is worth the reader's minute: what it gives the buyer, what is unusual about how it came together, or what it says about who is buying in this trade. Use the most telling fact in the packet. State the fact and let it carry the point.
3. Then the terms, in whatever the packet holds: price, structure, who is staying on, when it closed or is expected to, advisers, lenders. If no price was given, say so once, in five words or fewer, and move on.
4. Then the company being bought: what it does and for whom, where it is, when it was founded and by whom, how large it is.
5. Then the buyer: what it is, how long it has owned the platform, what else it has bought in this trade, the size and year of its fund when that bears on the deal.
6. Then, if the packet has it, who else is buying in the trade.
7. End on a fact: when the deal is expected to close, what the buyer has said it will do next, or the most recent earlier deal. Do not end on a conclusion, a prediction or a line that sums the story up.

Leave out any of steps 3 to 6 that the packet cannot fill. ${o.lead ? "This is today's lead story, so use everything the packet supports." : "A short story that is all fact is better than a long one."} Typical length is ${STORY_WORDS.lo} to ${STORY_WORDS.hi} words; a thin packet makes a story of 120 to 200. Never pad.

HOW IT IS WRITTEN
- Paragraphs of one to three sentences. One subject to a paragraph.
- Past tense for what happened. Plain verbs: bought, sold, agreed to buy, closed, said. A company is "it", not "they".
- Full name on first reference, then the short one: "Bertram Capital Management", then "Bertram".
- Numbers the way a newspaper prints them: "$440 million", "26 add-on acquisitions", "six distribution centers", "Dec. 18".
- Say what a thing is before you say what it means. If a paragraph makes an inference, the fact it rests on is in the same paragraph.
- No first person. No "our read", no advice to the reader, no questions.
- No words of praise or promotion, whoever used them first: leading, premier, world-class, unmatched, strategic, transformative, excited, pleased. Describe what the company does.
- No sentence that could be moved to a story about a different deal and still be true.
${o.quiet
    ? `- This deal was not announced by the buyer. Write it as fact, in your own voice. Do not write "announced", "said" or "confirmed" about any party, and do not quote anyone.`
    : `- Attribute sparingly, and only to the parties themselves: "Clairvest said", "the companies said". At most one direct quotation in the story, ${QUOTE_MAX_WORDS} words or fewer, copied exactly from THE ANNOUNCEMENT and attributed to the person by name and title. Use one only when it gives a reason or a plan in the speaker's own words. Most stories have none.`}
- Never mention a press release, a website, a filing, a publication, a database, a search, or how the deal came to be known. Never mention the packet.

FACTS
- Every name, place, date and figure in the story is in the packet. Nothing from memory, however sure you are of it.
- Do no arithmetic. No ages worked out from founding years, no gaps between dates, no percentages or totals of your own. If the packet says "founded in 1993", write that.
- Where the packet's facts disagree with each other, leave both out.
- If the packet labels the deal one way and the facts show another (who is the buyer, who is the seller), follow the facts.

THE HEADLINE AND DEK
- Headline: 6 to 12 words, sentence case, present tense, a subject and a verb. It names the buyer and the company bought, or says what the company is. It carries the price when there is one. No colon, no pun, no question.
- Dek: one sentence, 25 words at most, giving the second most important fact. It does not repeat the headline.

THE BRIEF
- This runs in the morning email in place of the story, with a link to it. ${BRIEF_WORDS.lo} to ${BRIEF_WORDS.hi} words, two or three sentences, and it must make sense to someone who never clicks.
- First sentence: the news, with the company identified by what it is. Then the one or two facts from the story that a deal professional would repeat to a colleague.
- Same rules as the story. No teaser, no "read more", nothing about the story itself.

OUTPUT: JSON only.
{"headline": "", "dek": "", "paragraphs": ["", ""], "brief": ""}`;
}

// ---------------------------------------------------------------------------
// Checking a story against what was reported
// ---------------------------------------------------------------------------
const sentencesOf = (t: string) => t.split(/(?<=[.!?]["”’']?)\s+(?=[A-Z"“$\d])/).map((s) => s.trim()).filter(Boolean);
export const wordCount = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
const normQuote = (t: string) => t.toLowerCase().replace(/[“”"]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();

// Capitalized words a reporter may use without the packet having them.
const COMMON = new Set(("january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec " +
  "monday tuesday wednesday thursday friday saturday sunday u.s us american north south east west northern southern eastern western midwest northeast southeast southwest northwest " +
  "the a an it its in on at by for from with and but or as of to that this those these he she they his her their who which while when after before since under until " +
  "chapter section ebitda llc inc corp co ltd lp plc ceo cfo coo cto chief executive officer president chairman founder managing director partner vice " +
  "private equity gp pulse terms neither both each no not one two three four five six seven eight nine ten").split(/\s+/));

const materialWords = (material: string) => new Set(material.toLowerCase().replace(/[’']s\b/g, "").split(/[^a-z0-9&.]+/).flatMap((w) => [w, w.replace(/\.+$/, ""), ...w.split(/[.&]/)]).filter(Boolean));

/** Capitalized words in `copy` (other than a sentence's first) that appear nowhere in `material`. */
export function unknownNames(copy: string, material: string): string[] {
  const have = materialWords(material);
  const out = new Set<string>();
  for (const s of sentencesOf(copy)) {
    // The first word of a sentence, and of a quotation inside it, is capitalized whatever it is.
    const body = s.replace(/^["“]?\S+\s*/, "").replace(/["“]\s*[A-Z][a-z]*/g, " ");
    for (const m of body.matchAll(/\b[A-Z][A-Za-z0-9&'’.]*[A-Za-z0-9]/g)) {
      for (const part of m[0].replace(/[’']s$/, "").split(/[-/]/)) {
        const w = part.toLowerCase().replace(/[’']s$/, "").replace(/\.+$/, "");
        if (w.length < 3 || COMMON.has(w) || have.has(w) || have.has(w.replace(/s$/, ""))) continue;
        if (w.split(/[.&]/).every((p) => !p || p.length < 3 || COMMON.has(p) || have.has(p))) continue;
        out.add(part);
      }
    }
  }
  return [...out];
}

/** Direct quotations in a passage: text inside double quotation marks, four words or more. */
export function quotations(t: string): string[] {
  return [...t.matchAll(/["“]([^"“”]{12,}?)["”]/g)].map((m) => m[1].trim()).filter((q) => wordCount(q) >= 4);
}

/** A quotation runs only when the announcement holds it word for word and it is short. */
export function quoteAllowed(q: string, page: string | null): boolean {
  if (!page || wordCount(q) > QUOTE_MAX_WORDS) return false;
  return normQuote(page).includes(normQuote(q).replace(/[,.]$/, ""));
}

// What gives away generated copy, or the trail a deal was found on. A sentence with one is cut.
const TRAIL = /\b(press release|news release|tombstones?|portfolio page|web ?site|sec filing|form (8-k|d|10-[kq])|8-k|10-[kq]|according to|reported by|sources?\b|linkedin|the packet|our (tracker|file|archive|records)|we (logged|tracked|found))/i;
const PUFF = /\b((a|the|one of the|among the) leading|premier|world-class|best-in-class|unmatched|unparalleled|cutting-edge|state-of-the-art|transformative|game-?changer|synerg(y|ies)|robust|landscape|poised|testament|underscores?|showcases?|bolsters?|excited|thrilled|pleased|delighted|proud)\b/i;
const VOICE = /\b(our read|high conviction|low conviction|we think|we expect|in our view|watch for|worth watching|remains to be seen|only time will tell|it'?s worth noting|notably|importantly|moreover|furthermore|ultimately|at its core|the takeaway|the bottom line)\b|\?$/i;
const SAID = /\b(announced|said|says|confirmed|stated|told|declined to)\b/i;

export interface StoryCheck {
  story: Story | null;
  /** Sentences taken out, each with the reason. */
  removed: { text: string; why: string }[];
  /** Why there is no story, when there is none. */
  refused: string | null;
}

export interface StoryMaterial {
  /** Everything the packet states, as one string. */
  material: string;
  /** The announcement's own text, when it was read. Quotations are checked against it. */
  page: string | null;
  /** A deal the buyer did not announce: no attribution, no quotations. */
  quiet: boolean;
}

function whyNot(s: string, m: StoryMaterial, quotesUsed: { n: number }): string | null {
  const figs = ungrounded(s, m.material);
  if (figs.length) return `figure not in the reporting (${figs.join(", ")})`;
  const names = unknownNames(s, m.material);
  if (names.length) return `name not in the reporting (${names.join(", ")})`;
  const t = s.match(TRAIL); if (t) return `says how it was found ("${t[0]}")`;
  const j = jargon(s); if (j) return `shows the bookkeeping ("${j}")`;
  const v = s.match(VOICE); if (v) return `opinion or filler ("${v[0]}")`;
  const qs = quotations(s);
  // Promotion inside a quotation is the speaker's; outside it, it is ours.
  const outside = qs.reduce((acc, q) => acc.replace(q, " "), s);
  const p = outside.match(PUFF); if (p) return `promotional ("${p[0]}")`;
  if (m.quiet && (qs.length || SAID.test(outside))) return "attribution on a deal that was not announced";
  for (const q of qs) {
    if (!quoteAllowed(q, m.page)) return "quotation not found word for word in the announcement";
    if (quotesUsed.n >= 1) return "a second quotation";
    quotesUsed.n++;
  }
  return null;
}

/**
 * Hold a drafted story to the reporting. Sentences that fail are removed; a story left too short,
 * or whose headline fails, is refused. Nothing is rewritten here: the checker cuts, it does not write.
 */
export function checkStory(raw: Partial<Story> | null | undefined, m: StoryMaterial): StoryCheck {
  const removed: StoryCheck["removed"] = [];
  const none = (refused: string): StoryCheck => ({ story: null, removed, refused });
  if (!raw?.headline || !Array.isArray(raw.paragraphs) || !raw.paragraphs.length) return none("no usable draft");
  const quotes = { n: 0 };
  const keep = (text: string, where: string): string =>
    sentencesOf(tidy(text)).filter((s) => {
      const why = whyNot(s, m, quotes);
      if (why) removed.push({ text: `${where}: ${s.slice(0, 140)}`, why });
      return !why;
    }).join(" ");

  const headline = tidy(String(raw.headline)).replace(/[.]$/, "");
  const headWhy = whyNot(headline, m, { n: 1 });
  if (headWhy) return none(`headline: ${headWhy}`);
  if (wordCount(headline) < 4 || wordCount(headline) > 16) return none(`headline is ${wordCount(headline)} words`);

  const paragraphs = raw.paragraphs.map((p, i) => keep(String(p ?? ""), `¶${i + 1}`)).filter(Boolean);
  const body = paragraphs.join(" ");
  if (wordCount(body) < STORY_WORDS.min) return none(`${wordCount(body)} words left after checking; a story needs ${STORY_WORDS.min}`);
  // The opening has to be the news. If the first paragraph was cut, what is left starts mid-story.
  if (!paragraphs.length || tidy(String(raw.paragraphs[0] ?? "")).slice(0, 40) !== paragraphs[0].slice(0, 40)) return none("the opening sentence did not hold up");

  const dek = raw.dek ? keep(String(raw.dek), "dek") || null : null;
  // A brief that loses a sentence still reads; one that loses everything falls back to the opening.
  let brief = raw.brief ? keep(String(raw.brief), "brief") : "";
  if (wordCount(brief) < 15) brief = sentencesOf(paragraphs.slice(0, 2).join(" ")).slice(0, 2).join(" ");
  if (wordCount(brief) > BRIEF_WORDS.hi + 25) brief = sentencesOf(brief).slice(0, 2).join(" ");
  return { story: { headline, dek, paragraphs, brief }, removed, refused: null };
}

/** What to tell the writer about a first draft, when there is time for a second. */
export function storyFeedback(raw: Partial<Story> | null, check: StoryCheck): string[] {
  const out = check.removed.map((r) => `"${r.text}" → ${r.why}. Rewrite the sentence from the packet or leave it out.`);
  if (check.refused) out.unshift(check.refused);
  const n = wordCount((raw?.paragraphs ?? []).join(" "));
  if (n > STORY_WORDS.hi * 1.4) out.push(`The story is ${n} words. Keep it under ${STORY_WORDS.hi}.`);
  const first = sentencesOf(String(raw?.paragraphs?.[0] ?? ""));
  if (first.length > 1 || wordCount(first[0] ?? "") > 42) out.push("The first paragraph must be one sentence of 35 words or fewer.");
  return out;
}

/** True when the packet's own text is about this deal: it names the company being bought. */
export function aboutDeal(text: string, target: string): boolean {
  const name = target.replace(/\s*\(.*?\)/g, "").replace(/,?\s+(inc|llc|l\.?p|ltd|corp|co|company|group|holdings)\.?$/i, "").trim();
  const words = name.split(/\s+/).filter((w) => w.length >= 3);
  if (!words.length) return false;
  const t = text.toLowerCase();
  // The whole short name, or its first two words: "Barnhart Bolt" for "Barnhart Bolt & Special Fasteners".
  return t.includes(name.toLowerCase()) || t.includes(words.slice(0, 2).join(" ").toLowerCase());
}

