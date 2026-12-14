import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getStaff, isInternalCall, unauthorized } from "../_shared/auth.ts";
import { unwrapRedirect } from "../_shared/links.ts";
import { fallbackSearchUrl, fetchFeed, hostQueue, parseFeed, unwrap, USER_AGENTS, type FeedItem as Item } from "../_shared/feeds.ts";
import { candidatesFor, DEALISH } from "../_shared/feed-candidates.ts";

// Credit-free content source. Reads every active feed in rss_feeds, pulls items from the
// last N days, optionally fetches the linked page for fuller text, and drops new URLs into
// scraped_content for process-content to classify. No third-party scraping service involved.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-pipeline-secret",
};
const MAX_AGE_DAYS = 3;
const MAX_ITEMS_PER_FEED = 40;
const MAX_ARTICLE_FETCHES = 60;   // across all feeds per run; keeps the run under the function timeout
const ARTICLE_CHARS = 6000;
const HOST_GAP_MS = 300;          // between two requests to the same host
const RUN_BUDGET_MS = 100000;     // feeds not started by then wait for tomorrow rather than time the function out
const FALLBACK_AFTER = 3;         // nights a feed must fail before its publisher is read through a news search instead
const CANDIDATES_PER_NIGHT = 12;

// etag and last_modified exist once migration 20261214190000_rss_feed_validators is applied; until then they are simply absent.
interface Feed { id: string; name: string; url: string; category_hint: string | null; fetch_article: boolean; consecutive_failures: number; firm_id?: string | null; etag?: string | null; last_modified?: string | null }

async function fetchWithTimeout(url: string, ms: number): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { headers: { "User-Agent": USER_AGENTS[0], Accept: "text/html, */*;q=0.5", "Accept-Language": "en-US,en;q=0.9" }, signal: ctl.signal, redirect: "follow" });
  } finally {
    clearTimeout(t);
  }
}

/** Plain-fetch the article and strip it to readable text. Many sites allow this; those that don't just return null. */
async function fetchArticleText(url: string): Promise<string | null> {
  try {
    const r = await fetchWithTimeout(url, 8000);
    if (!r.ok) return null;
    const ct = r.headers.get("content-type") ?? "";
    if (!ct.includes("html")) return null;
    const html = await r.text();
    const body = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<nav[\s\S]*?<\/nav>/gi, " ").replace(/<header[\s\S]*?<\/header>/gi, " ").replace(/<footer[\s\S]*?<\/footer>/gi, " ");
    // Prefer <article> or the densest <p> run
    const article = body.match(/<article[\s\S]*?<\/article>/i)?.[0] ?? body;
    const paras = (article.match(/<p[\s>][\s\S]*?<\/p>/gi) ?? []).map((p) => unwrap(p)).filter((p) => p.length > 40);
    const text = paras.join("\n").slice(0, ARTICLE_CHARS);
    return text.length > 200 ? text : null;
  } catch {
    return null;
  }
}

serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  if (!isInternalCall(req) && !(await getStaff(req, supabase))) return unauthorized(corsHeaders);

  try {
    const started = Date.now();
    const { data: feeds, error } = await supabase.from("rss_feeds").select("*").eq("is_active", true);
    if (error) throw new Error(error.message);
    if (!feeds?.length) return new Response(JSON.stringify({ message: "No active feeds", created: 0 }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const cutoff = Date.now() - MAX_AGE_DAYS * 86400000;
    // Every fourth day the validators are left out, so a server that answers 304 by mistake cannot hide a feed for long.
    const useValidators = new Date().getUTCDate() % 4 !== 0;
    const onHost = hostQueue(HOST_GAP_MS);
    let articleFetches = 0;
    const report: Record<string, { status: string; items: number; new: number }> = {};
    let totalNew = 0, viaSearchCount = 0;

    // Hosts side by side, feeds on the same host one after another; article fetches inside each feed sequential to be polite.
    await Promise.all((feeds as Feed[]).map(async (feed) => {
      let status = "ok", items: Item[] = [], created = 0, viaSearch = false, unchanged = false;
      let etag: string | null = null, lastModified: string | null = null;
      try {
        const r = await onHost(feed.url, async () => {
          if (Date.now() - started > RUN_BUDGET_MS) return null;
          return await fetchFeed(feed.url, { validators: useValidators ? { etag: feed.etag, lastModified: feed.last_modified } : {} });
        });
        if (!r) { report[feed.name] = { status: "skipped: out of time", items: 0, new: 0 }; return; }
        status = r.status; unchanged = r.notModified; etag = r.etag; lastModified = r.lastModified;
        if (r.xml) { items = parseFeed(r.xml); if (!items.length) status = "empty"; }
      } catch (e) {
        status = `fetch error: ${String(e).slice(0, 80)}`;
      }

      // The publisher has refused or lost its feed for several nights: read what a news search
      // indexed from that publisher instead. The feed keeps failing in the log until it is repaired.
      if (status !== "ok" && (feed.consecutive_failures ?? 0) + 1 >= FALLBACK_AFTER && Date.now() - started < RUN_BUDGET_MS) {
        const alt = fallbackSearchUrl(feed.url, { firm: Boolean(feed.firm_id), days: MAX_AGE_DAYS });
        if (alt) {
          try {
            const f = await onHost(alt, () => fetchFeed(alt, { maxAttempts: 1 }));
            const found = f.xml ? parseFeed(f.xml) : [];
            if (found.length) { items = found; viaSearch = true; viaSearchCount++; }
          } catch { /* the search did not answer; the feed stays failing */ }
        }
      }

      const recent = items.filter((i) => !i.published || i.published.getTime() >= cutoff).slice(0, MAX_ITEMS_PER_FEED);
      if (recent.length) {
        // A click-tracker link (Bing News) is stored as the publisher's own address. Rows saved
        // before this change hold the tracker address, so both spellings count as seen.
        const tracked = new Map<string, string>();
        for (const i of recent) { const direct = unwrapRedirect(i.link); if (direct) { tracked.set(direct, i.link); i.link = direct; } }
        const urls = [...recent.map((i) => i.link), ...tracked.values()];
        const { data: existing } = await supabase.from("scraped_content").select("url").in("url", urls);
        const seen = new Set((existing ?? []).map((x: { url: string }) => x.url));
        for (const it of recent) {
          if (seen.has(it.link) || seen.has(tracked.get(it.link) ?? "")) continue;
          let content = it.summary;
          // A news-search link is a redirect page, not the article: nothing to fetch there.
          if (feed.fetch_article && !viaSearch && articleFetches < MAX_ARTICLE_FETCHES) {
            articleFetches++;
            const full = await fetchArticleText(it.link);
            if (full && full.length > content.length) content = full;
          }
          const { error: insErr } = await supabase.from("scraped_content").insert({
            url: it.link, title: it.title.slice(0, 300), raw_content: content, source_name: feed.name, feed_id: feed.id,
            published_at: it.published?.toISOString() ?? null, category_hint: feed.category_hint, scraped_at: new Date().toISOString(),
          });
          if (!insErr) created++;
          else if (!/duplicate/i.test(insErr.message)) console.error(`[rss] insert ${feed.name}: ${insErr.message}`);
        }
      }

      totalNew += created;
      const shown = viaSearch ? `${status}; read through news search` : status;
      report[feed.name] = { status: shown, items: items.length, new: created };
      const row: Record<string, unknown> = {
        last_fetched_at: new Date().toISOString(), last_status: shown.slice(0, 120), last_new_count: created,
        consecutive_failures: status === "ok" ? 0 : (feed.consecutive_failures ?? 0) + 1,
      };
      if (!unchanged) row.last_item_count = items.length;   // a 304 says nothing about how many items the feed holds
      if (status === "ok" && !unchanged && "etag" in feed) { row.etag = etag; row.last_modified = lastModified; }
      await supabase.from("rss_feeds").update(row).eq("id", feed.id);
      console.log(`[rss] ${feed.name}: ${shown}, ${items.length} items, ${created} new`);
    }));

    // Feeds we might add: try a few from here, where it counts, and say what answered. Nothing is stored.
    const candidates: Record<string, { url: string; status: string; items: number; newest: string | null; last7: number; dealish: number }> = {};
    const { data: allFeeds } = await supabase.from("rss_feeds").select("url");
    const tryTonight = candidatesFor(Math.floor(Date.now() / 86400000), CANDIDATES_PER_NIGHT, (allFeeds ?? []).map((f: { url: string }) => f.url));
    const week = Date.now() - 7 * 86400000;
    await Promise.all(tryTonight.map(async (c) => {
      if (Date.now() - started > RUN_BUDGET_MS) return;
      try {
        const r = await onHost(c.url, () => fetchFeed(c.url, { maxAttempts: 2, timeoutMs: 8000 }));
        const items = r.xml ? parseFeed(r.xml) : [];
        const dated = items.filter((i) => i.published).sort((a, b) => b.published!.getTime() - a.published!.getTime());
        const last7 = dated.filter((i) => i.published!.getTime() >= week);
        candidates[c.name] = { url: c.url, status: r.status, items: items.length, newest: dated[0]?.published?.toISOString().slice(0, 10) ?? null, last7: last7.length, dealish: last7.filter((i) => DEALISH.test(i.title)).length };
      } catch (e) {
        candidates[c.name] = { url: c.url, status: `fetch error: ${String(e).slice(0, 60)}`, items: 0, newest: null, last7: 0, dealish: 0 };
      }
    }));

    const failing = Object.entries(report).filter(([, r]) => r.status !== "ok").map(([n, r]) => `${n} (${r.status})`);
    const answered = Object.values(candidates).filter((c) => c.status === "ok" && c.items > 0).length;
    return new Response(JSON.stringify({
      message: `RSS: ${totalNew} new items from ${feeds.length} feeds${failing.length ? `; ${failing.length} feed(s) failing${viaSearchCount ? `, ${viaSearchCount} of them read through a news search` : ""}` : ""}; ${answered} of ${tryTonight.length} candidate feeds answered`,
      created: totalNew, feeds: report, candidates,
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("scrape-rss", error);
    return new Response(JSON.stringify({ error: String(error) }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
