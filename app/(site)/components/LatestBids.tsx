"use client";

import Link from "next/link";
import { CldImage } from "next-cloudinary";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { formatPrice, formatDisplayName } from "@/domain/utils/format";
import type { RecentBid } from "@/domain/types";

function CoverPreview({ src, onDismiss }: { src: string; onDismiss: () => void }) {
  const preview = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const photo = preview.current!;
    const link = photo.parentElement!;
    const list = link.closest("ol")!;
    const header = document.querySelector("header");

    // Fixed positioning escapes the horizontally scrolling list on small screens.
    function position() {
      const anchor = link.getBoundingClientRect();
      const rows = list.getBoundingClientRect();
      const { width, height } = photo.getBoundingClientRect();
      const margin = 8;
      const firstRow = anchor.top === rows.top;
      const lowerEdge = firstRow ? rows.bottom : anchor.bottom;
      const headerBottom = header?.getBoundingClientRect().bottom ?? 0;
      const above = rows.top - headerBottom;
      const below = window.innerHeight - lowerEdge;
      // Open outwards from each row, flipping to the other side of the list if needed.
      const openAbove = below < height ? above > below : firstRow && above >= height;
      const left = anchor.left + (anchor.width - width) / 2;
      const offscreen = anchor.right <= rows.left || anchor.left >= rows.right ||
        anchor.bottom <= headerBottom || anchor.top >= window.innerHeight;
      photo.style.visibility = offscreen ? "hidden" : "";
      photo.style.left = `${Math.max(margin, Math.min(left, document.documentElement.clientWidth - width - margin))}px`;
      photo.style.top = `${openAbove ? rows.top - height : lowerEdge}px`;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onDismiss();
    }

    position();
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onDismiss]);

  return (
    <span
      ref={preview}
      aria-hidden="true"
      className="fixed z-50 w-60 max-w-[calc(100vw-1rem)] py-2"
    >
      <CldImage
        src={src}
        alt=""
        width={240}
        height={150}
        crop="fill"
        loading="eager"
        onError={onDismiss}
        className="aspect-[16/10] w-full rounded-xl border-4 border-white bg-slate-100 object-cover shadow-xl ring-1 ring-slate-950/10"
      />
    </span>
  );
}

export default function LatestBids({ bids }: { bids: RecentBid[] }) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const dismiss = useCallback(() => setActiveId(null), []);

  return (
    <section aria-labelledby="latest-bids-title">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h2 id="latest-bids-title" className="text-lg font-bold tracking-tight text-slate-950">
          Latest Bids
        </h2>
        {bids.length ? (
          <ol className="mt-3 grid auto-cols-[min(76%,15rem)] grid-flow-col grid-rows-2 gap-x-4 gap-y-3 overflow-x-auto pb-1 [scrollbar-width:thin] lg:grid-flow-row lg:grid-cols-5 lg:grid-rows-none">
            {bids.map((bid) => (
              <li key={bid.id} className="min-w-0 break-words">
                <Link
                  href={`/listing/${bid.listingId}`}
                  onPointerEnter={(event) => {
                    if (event.pointerType !== "touch") setActiveId(bid.id);
                  }}
                  onPointerLeave={activeId === bid.id ? dismiss : undefined}
                  onFocus={(event) => {
                    if (event.currentTarget.matches(":focus-visible")) setActiveId(bid.id);
                  }}
                  onBlur={activeId === bid.id ? dismiss : undefined}
                  className="group block h-full border-l-2 border-amber-400 pl-3 hover:border-amber-600 focus-visible:-outline-offset-2 focus-visible:outline-amber-600"
                >
                  <span className="block text-xs text-slate-600">
                    <strong className="text-sm tabular-nums text-slate-950">{formatPrice(bid.amount)}</strong>
                    {" by "}{formatDisplayName(bid.bidderName, "Bidder")}
                  </span>
                  <span className="text-sm font-medium text-slate-700 underline decoration-slate-300 underline-offset-2 group-hover:text-amber-700 group-focus-visible:text-amber-700">
                    {bid.auctionTitle}
                  </span>
                  {activeId === bid.id && bid.coverImage && (
                    <CoverPreview src={bid.coverImage} onDismiss={dismiss} />
                  )}
                </Link>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-1 text-sm text-slate-600">No bids yet.</p>
        )}
      </div>
    </section>
  );
}
