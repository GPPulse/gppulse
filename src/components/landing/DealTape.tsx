import type { LiveDeal } from "@/hooks/useLiveDeals";
import { TYPE_LABEL } from "./Hero";

/**
 * The tape: the newest deals in the tracker, moving right to left across the top of the page.
 * It stops when you point at it or tab into it, and does not move at all for readers who have
 * asked their system for less motion. The list is printed twice so the loop has no seam; the
 * second copy is hidden from screen readers.
 */
export const DealTape = ({ deals }: { deals: LiveDeal[] }) => {
  if (deals.length < 4) return null;
  const run = (hidden: boolean) => (
    <ul className="tape-run flex shrink-0 items-center" aria-hidden={hidden || undefined}>
      {deals.map((d) => (
        <li key={d.id} className="flex items-center whitespace-nowrap pr-10 text-[13px]">
          <span className="mr-2 font-semibold text-accent-ink">{TYPE_LABEL[d.type] ?? "Deal"}</span>
          {d.path ? <a href={d.path} tabIndex={hidden ? -1 : undefined} className="hover:underline underline-offset-2">{d.headline}</a> : d.headline}
          {d.where && <span className="ml-2 text-foreground/55">{d.where}</span>}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="tape border-b-2 border-foreground bg-[hsl(var(--ledger))] text-foreground" role="region" aria-label="Latest deals in the tracker">
      <div className="tape-track flex h-10 items-center overflow-hidden">
        {run(false)}
        {run(true)}
      </div>
    </div>
  );
};
