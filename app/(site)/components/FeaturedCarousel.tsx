"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { FiChevronLeft, FiChevronRight } from "react-icons/fi";
import useHorizontalSwipe from "@/app/hooks/useHorizontalSwipe";
import type { PublicListing } from "@/domain/listing/listing-codec";
import { listingTitle } from "@/domain/listing/listing-display";
import FeaturedAuction from "./FeaturedAuction";
import styles from "./FeaturedCarousel.module.css";

const motionQuery = "(prefers-reduced-motion: reduce)";

function subscribeMotion(onChange: () => void) {
  const media = window.matchMedia?.(motionQuery);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

export default function FeaturedCarousel({ listings, currentUserId }: {
  listings: PublicListing[];
  currentUserId?: string | null;
}) {
  const [selection, setSelection] = useState<{ id: string; direction?: "next" | "previous" }>({ id: listings[0].id });
  const [pointer, setPointer] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const reducedMotion = useSyncExternalStore(subscribeMotion, () => window.matchMedia?.(motionQuery).matches ?? false, () => false);
  const rotating = !reducedMotion && pointer === null && !focused;
  const showArrows = focused || pointer === "mouse" || pointer === "pen";
  const arrowClass = `grid size-11 place-items-center rounded-full bg-slate-950/75 text-white hover:bg-slate-950 hover:text-amber-300 focus-visible:outline-amber-400 motion-safe:transition-opacity ${showArrows ? "pointer-events-auto" : "opacity-0"}`;

  // A server refresh can reorder or remove a featured Listing.
  const index = Math.max(0, listings.findIndex((listing) => listing.id === selection.id));
  const previous = (index + listings.length - 1) % listings.length;
  const next = (index + 1) % listings.length;
  const nextId = listings[next].id;
  const showPrevious = () => setSelection({ id: listings[previous].id, direction: "previous" });
  const showNext = () => setSelection({ id: nextId, direction: "next" });
  const swipe = useHorizontalSwipe(showPrevious, showNext);

  useEffect(() => {
    if (!rotating) return;
    const timer = window.setTimeout(() => setSelection({ id: nextId, direction: "next" }), 5000);
    return () => window.clearTimeout(timer);
  }, [rotating, nextId]);

  return (
    <section
      aria-label="Featured auctions"
      aria-roledescription="carousel"
      className="relative"
      onPointerEnter={(event) => setPointer(event.pointerType)}
      onPointerLeave={() => setPointer(null)}
      onFocus={(event) => setFocused(event.target.matches(":focus-visible"))}
      onBlur={() => setFocused(false)}
    >
      <div
        data-swipe-area
        data-direction={selection.direction}
        {...swipe}
        className={`${styles.track} grid touch-pan-y touch-pinch-zoom select-none`}
      >
        {listings.map((listing, i) => (
          <div
            key={listing.id}
            inert={i !== index}
            aria-hidden={i !== index}
            className="col-start-1 row-start-1 flex min-w-0"
          >
            <FeaturedAuction
              listing={listing}
              currentUserId={currentUserId}
              photoPriority={i === index ? "high" : i === previous || i === next ? "low" : "off"}
            />
          </div>
        ))}
      </div>
      <div
        className="pointer-events-none absolute inset-x-3 top-1/2 z-10 flex -translate-y-1/2 justify-between"
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          if (event.key === "ArrowLeft") showPrevious();
          else showNext();
        }}
      >
        <button type="button" aria-label="Previous featured auction" onClick={showPrevious} className={arrowClass}>
          <FiChevronLeft size={26} aria-hidden="true" />
        </button>
        <span className="sr-only" aria-live={rotating ? "off" : "polite"} aria-atomic="true">
          {listingTitle(listings[index])}, auction {index + 1} of {listings.length}
        </span>
        <button type="button" aria-label="Next featured auction" onClick={showNext} className={arrowClass}>
          <FiChevronRight size={26} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
