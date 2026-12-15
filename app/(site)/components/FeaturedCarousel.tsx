"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import CarouselArrows from "@/app/components/CarouselArrows";
import useHorizontalSwipe from "@/app/hooks/useHorizontalSwipe";
import type { PublicListing } from "@/domain/listing/listing-codec";
import { listingTitle } from "@/domain/listing/listing-display";
import FeaturedAuction from "./FeaturedAuction";
import styles from "@/app/components/Carousel.module.css";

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
      <CarouselArrows
        previousLabel="Previous featured auction"
        nextLabel="Next featured auction"
        visible={showArrows}
        onPrevious={showPrevious}
        onNext={showNext}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          if (event.key === "ArrowLeft") showPrevious();
          else showNext();
        }}
      />
      <span className="sr-only" aria-live={rotating ? "off" : "polite"} aria-atomic="true">
        {listingTitle(listings[index])}, auction {index + 1} of {listings.length}
      </span>
    </section>
  );
}
