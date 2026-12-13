"use client";

import Link from "next/link";
import { useCoverPreview } from "./ListingPreviewLink";
import { formatPrice, formatDisplayName } from "@/domain/utils/format";
import type { RecentBid } from "@/domain/types";

export default function LatestBids({ bids }: { bids: RecentBid[] }) {
  const previewFor = useCoverPreview();

  return (
    <section aria-labelledby="latest-bids-title">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h2 id="latest-bids-title" className="text-lg font-bold tracking-tight text-slate-950">
          Latest Bids
        </h2>
        {bids.length ? (
          <ol className="mt-3 grid auto-cols-[min(76%,15rem)] grid-flow-col grid-rows-2 gap-x-4 gap-y-3 overflow-x-auto pb-1 [scrollbar-width:thin] lg:grid-flow-row lg:grid-cols-5 lg:grid-rows-none">
            {bids.map((bid) => {
              const { linkProps, preview } = previewFor(bid.id, bid.coverImage);
              return (
                <li key={bid.id} className="min-w-0 break-words">
                  <Link
                    href={`/listing/${bid.listingId}`}
                    {...linkProps}
                    className="group block h-full border-l-2 border-amber-400 pl-3 hover:border-amber-600 focus-visible:-outline-offset-2 focus-visible:outline-amber-600"
                  >
                    <span className="block text-xs text-slate-600">
                      <strong className="text-sm tabular-nums text-slate-950">{formatPrice(bid.amount)}</strong>
                      {" by "}{formatDisplayName(bid.bidderName, "Bidder")}
                    </span>
                    <span className="text-sm font-medium text-slate-700 underline decoration-slate-300 underline-offset-2 group-hover:text-amber-700 group-focus-visible:text-amber-700">
                      {bid.auctionTitle}
                    </span>
                    {preview}
                  </Link>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="mt-1 text-sm text-slate-600">No bids yet.</p>
        )}
      </div>
    </section>
  );
}
