import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { cleanDeals, proofCounts, rankSponsors } from "../../api/_lib/core.js";
import { dealHeadline, dealPath } from "../../api/_lib/tracker.js";

export interface LiveDeal {
  id: string;
  headline: string;
  path: string | null;
  type: string;
  where: string;
  day: string | null;
  quiet: boolean;
}
export interface LiveTracker {
  latest: LiveDeal[];
  week: number;
  total: number;
  sponsors: number;
}

const COLS = "id,sponsor,target,platform,deal_type,sector,sub_sector,hq_state,announced_on,created_at,first_seen_on,date_known,duplicate_of,hidden,source_url,below_radar";

/**
 * The tracker as the landing page shows it: the newest deals and three counts. Rows go through the
 * same cleaning the server pages use, so the numbers here match the ones printed on /deals.
 */
export function useLiveDeals() {
  return useQuery<LiveTracker>({
    queryKey: ["live-deals"],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.from("deals").select(COLS).eq("hidden", false).order("created_at", { ascending: false }).limit(1000);
      if (error) throw error;
      const rows = cleanDeals(data ?? []) as Record<string, string | boolean | null>[];
      const latest = rows.filter((d) => dealPath(d)).slice(0, 14).map((d) => ({
        id: String(d.id),
        headline: dealHeadline(d) as string,
        path: dealPath(d) as string | null,
        type: String(d.deal_type ?? "deal"),
        where: [d.sub_sector || d.sector, d.hq_state].filter(Boolean).join(", "),
        day: (d.first_seen_on as string | null) ?? String(d.created_at ?? "").slice(0, 10),
        quiet: Boolean(d.below_radar),
      }));
      return { latest, week: proofCounts(rows).week, total: rows.length, sponsors: rankSponsors(rows).length };
    },
  });
}
