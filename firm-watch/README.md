# Firm watch

Keeps the newsletter anchored to true middle-market sponsors. The watchlist is 860 active
US firms with AUM of $2B or less (`pe_firm_sources.watchlist = true`), tiered by how
recently they did a deal (`watch_tier` 1 = last 12 months … 4 = none in 5 years).

## How it fits the pipeline

    firm sites ─┐
    Google News ┼─ firm-watch crawl (GitHub Actions, 19:47 UTC) ─┐
    firm emails ── inbound-email (edge function) ────────────────┼─ scraped_content
    wires, feeds ─ scrape-rss (existing) ────────────────────────┘        │
                                             process-content (flags watchlist firms)
                                                                          │
                                             generate-newsletter (watchlist ranked first)

| Piece | Where | What it does |
|---|---|---|
| Discovery | `src/discover.mjs` | Visits each firm's site once. Saves its news page, RSS feed, LinkedIn page and mailing-list form to `pe_firm_sources`. |
| Crawl | `src/crawl.mjs` | Daily. Reads each news page or feed, keeps links the database has not seen, pulls the article text, queues deals, exits, fund closes and promotions for the classifier. Searches Google News for tier 1–2 firms. |
| Database access | `supabase/functions/firm-watch` | The only way the crawler touches the database. Authenticated with `PIPELINE_SECRET`, like the pipeline. |
| Email intake | `supabase/functions/inbound-email` | Resend calls it for mail sent to `watch@in.thegppulse.com`. Logs to `watch_inbox`; firm announcements also go to the classifier. |
| Crawl plan | `src/plan.mjs` | Shards, reading order, the checkpoint and the deadline. |
| Schedule | `.github/workflows/firm-watch.yml` | Three crawl slices a day (four site shards, one search job, one job for portfolio and BDC watch), Sunday retry of firms with no source, manual runs. |

## Deals nobody announces

Two more sources feed the same queue:

- **Advisor and lender tombstones.** `data/advisors.json` lists M&A advisors and lenders
  (`source_kind` advisor / lender). Discovery finds each one's closed-transactions page; the
  crawl reads it with `extractTombstones` and queues new blocks. The classifier is told the
  source is the advisor or lender on the deal, not the buyer.
- **Portfolio watch** (`src/portfolio.mjs`). Finds each sponsor's portfolio page, stores the
  company names on it, and on later runs sends new names to the Editor's Desk as `overheard`
  items with status `submitted`. These are inferences. They are never published automatically.
  A swing of more than three additions is treated as a redesign and only re-baselined.

## Add-ons, and who owns the buyer

Add-ons are announced by the platform company, and its release usually does not name the sponsor.
Four pieces deal with that:

- **Owner lookup** (`supabase/functions/_shared/platforms.ts`). One map from company to sponsor,
  built from the tracker (add-on rows, platform deals, exits), the desk's own entries
  (`platform_owners`, once migration `20261214230000` is applied) and the portfolio pages read in
  the last three weeks. The classifier and the deal extractor are handed the owner when a
  headline's buyer is on file and the text names no sponsor. The text wins when it names another.
  A name three sponsors list, or a short name two list, is not used.
- **Tracker platforms** (`trackerPlatforms` in `src/crawl.mjs`). Platforms that already bought
  something in the tracker are searched in Google News every night, first, before the phrase sweep
  and the per-firm searches. The rest of the portfolio names still rotate over five days.
- **Platform sites** (`data/platforms.json`, kind `platform`). A platform's own news page, read like
  any other source, with its owner in `focus`. Needs the same migration; until then the sync
  reports the rows as refused and carries on. Add a row only with a site you have opened.
- **Follow-up searches** (`src/followup.mjs`). A new name on a portfolio page, or a pictured
  tombstone with no link, is searched in Google News and matching, dated headlines go to the
  classifier. The portfolio signal is still filed to the Editor's Desk as before.
  `--no-follow-up` turns it off; `--follow-up 40` caps the searches.

## Promotions nobody announces

**Team watch** (`src/team.mjs`, `.github/workflows/team-watch.yml`, daily 19:23 UTC). Finds each
sponsor's team page, stores every name and title on it (`pe_firm_sources.team_members`) and
compares the page with the stored copy on later runs. Every change is kept in `people_moves`.

| Change on the page | What happens |
|---|---|
| Title moves up the ladder, to vice president or above | People section, worded as what the firm's page shows. Skipped if the firm's own announcement is already in the tracker. |
| New name at director / principal or above | Editor's Desk (`overheard`, `submitted`). Not published. |
| Name gone, director / principal or above | Editor's Desk. Never published from here. |
| Junior moves, sideways changes (Principal to Director), advisors | `people_moves` only. |

Titles are ranked on one ladder (`titleRank`): analyst, associate, senior associate, vice
president, principal or director, managing director, partner, managing partner. Operating
partners and advisors are off the ladder. People are matched by name without middle initials,
suffixes or credentials. A run in which more than a quarter of the names come or go, or more
than half the titles change, is treated as a redesign and only re-baselined. One team page per
firm is read; a team split across several pages is only partly covered.

The classifier (`process-content`) also lists each person named in a people item, so a release
announcing six promotions becomes six `people_moves` rows with `source = 'announcement'`.

The first time a firm is crawled its archive is recorded as already seen and only items
from the last 10 days are queued. The crawler identifies itself as `GPPulseBot`, obeys
robots.txt and makes two or three requests per firm per day.

Each run uploads three lists as the `firm-watch-lists` artifact: `linkedin-pages.csv`,
`signup-forms.csv` and `needs-review.csv` (firms whose site could not be read).

## Email intake setup

1. Resend → Domains → add `in.thegppulse.com` with receiving on; add the MX record it shows at the DNS host.
2. Resend → Webhooks → add `https://<project-ref>.supabase.co/functions/v1/inbound-email` for the `email.received` event.
3. Save that webhook's signing secret as the repo secret `RESEND_INBOUND_WEBHOOK_SECRET` and re-run **Deploy backend**.
4. Subscribe `watch@in.thegppulse.com` to the firms in `signup-forms.csv`. Confirmation links appear in `watch_inbox.confirm_url`.

## LinkedIn

Not automated. LinkedIn's terms prohibit automated following and scraping, and bulk scripted
follows put the account at risk. `linkedin-pages.csv` lists each firm's company page, most
active firms first, for following by hand.

## Local

    cd firm-watch && npm ci && npm test
    SUPABASE_PROJECT_REF=… SUPABASE_ANON_KEY=… PIPELINE_SECRET=… node src/discover.mjs --tier 1 --limit 20
    SUPABASE_PROJECT_REF=… SUPABASE_ANON_KEY=… PIPELINE_SECRET=… node src/crawl.mjs --dry --no-gnews

## Tombstone sweep (`src/tombstones.mjs`)

Runs from `.github/workflows/tombstone-sweep.yml`, daily at 18:35 UTC.

- Reads every transactions page on file for advisors and lenders and queues deals the database has not seen.
- Looks for a transactions page at advisors and lenders with none on file, a seventh of them a night.
- Reads three kinds of tombstone: deals written out in the markup, deals in the text of a rendered page, and deals posted as pictures (company from the file name, month from the upload folder, announcement from the card's link). A pictured deal with no link is recorded but not queued: nothing on the page says who bought what.
- Pages that only show their deals once rendered go through Apify's Web Fetch when the `APIFY_TOKEN` repo secret is set, otherwise through the local headless browser. `--max-render` (default 150) caps rendered loads per run.
- A site that refused the crawler at discovery (401, 403, 429) or could not be reached is skipped. Rendering is never used to get past a refusal, and robots.txt is checked for every page.
- A page read for the first time is its back catalogue: only deals dated in the last ten days (or pictured deals uploaded this month) are queued.

`node src/crawl.mjs --no-tombstones` leaves transactions pages to this job. The firm-watch workflow does not pass it yet, so both read them; the second to arrive finds nothing new.


## How the crawl finishes

From Dec 3 to Dec 14, 2026 every crawl (11 runs) was cancelled at its time limit; the Dec 14 run
was inside the per-firm Google News search. Because the crawl saved only at the very end, a
cancelled run saved nothing. Since then:

- **Shards.** `--shard 0/4` reads the quarter of the firms whose id hashes to 0. The workflow runs
  four shards side by side. The Google News searches run in their own job.
- **Order.** Firms with deals in the tracker in the last 90 days first, then by tier, then
  whichever has waited longest.
- **Checkpoint.** Every 120 firms (`--batch`) the new items are saved and the firms stamped
  (`last_scraped_at`). `--fresh-hours 5` skips a firm stamped in the last five hours, so a second
  run the same day carries on where the first stopped.
- **Deadline.** `--budget-min` is the clock for the run. Each phase checks it, stops and saves.
  A search phase also stops when Google answers 429 or eight searches in a row return nothing.
- **Three slices a day.** GitHub starts scheduled jobs hours late. Whichever slices arrive, the
  work is not repeated: sites by `--fresh-hours`, searches by `--search-fresh-hours`.
