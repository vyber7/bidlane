"use client";

import Link from "next/link";
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import AuctionPhoto from "@/app/components/AuctionPhoto";

function CoverPreview({ src, onDismiss }: { src: string; onDismiss: () => void }) {
  const preview = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const photo = preview.current!;
    const link = photo.parentElement!;
    // A standalone link anchors its own preview. Bid rows share a scrolling list.
    const list = link.closest("ol");
    const header = document.querySelector("header");

    // Fixed positioning escapes the horizontally scrolling list on small screens.
    function position() {
      const anchor = link.getBoundingClientRect();
      const rows = list?.getBoundingClientRect() ?? anchor;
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
      <AuctionPhoto
        src={src}
        alt=""
        sizes="240px"
        loading="eager"
        onError={onDismiss}
        className="rounded-lg bg-slate-100 shadow-xl ring-4 ring-white"
      />
    </span>
  );
}

export function useCoverPreview() {
  const [activeId, setActiveId] = useState<string | null>(null);
  const dismiss = useCallback(() => setActiveId(null), []);

  return function previewFor(id: string, src?: string | null) {
    const active = activeId === id;
    return {
      linkProps: {
        onPointerEnter(event: React.PointerEvent<HTMLAnchorElement>) {
          if (event.pointerType !== "touch") setActiveId(id);
        },
        onPointerLeave: active ? dismiss : undefined,
        onFocus(event: React.FocusEvent<HTMLAnchorElement>) {
          if (event.currentTarget.matches(":focus-visible")) setActiveId(id);
        },
        onBlur: active ? dismiss : undefined,
      },
      preview: active && src ? <CoverPreview src={src} onDismiss={dismiss} /> : null,
    };
  };
}

export default function ListingPreviewLink({ listingId, coverImage, className, children }: {
  listingId: string;
  coverImage?: string | null;
  className: string;
  children: ReactNode;
}) {
  const previewFor = useCoverPreview();
  const { linkProps, preview } = previewFor(listingId, coverImage);
  return (
    <Link href={`/listing/${listingId}`} className={className} {...linkProps}>
      {children}
      {preview}
    </Link>
  );
}
