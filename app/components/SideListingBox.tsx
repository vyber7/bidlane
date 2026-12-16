"use client";

import clsx from "clsx";
import ReserveBadge from "./ReserveBadge";
import { reserveBadge } from "@/domain/auction/auction-display";
import AuctionPhoto from "./AuctionPhoto";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { FiClock } from "react-icons/fi";
import useAuction from "@/app/hooks/useAuction";
import { auctionPrice } from "@/domain/auction/auction-lifecycle";
import { listingTitle } from "@/domain/listing/listing-display";
import type { PublicListing } from "@/domain/listing/listing-codec";
import { formatPrice } from "@/domain/utils/format";

function Price({ label, amount }: { label: string; amount: number | null }) {
  return (
    <>
      <span>{label}</span>
      <strong className="text-sm leading-tight min-[360px]:text-base/tight">
        {amount === null ? "Not available" : formatPrice(amount)}
      </strong>
    </>
  );
}

export default function SideListingBox({ auction }: { auction: PublicListing }) {
  if (auction.status === "LIVE" || auction.scheduleId) return <TimedAuctionCard auction={auction} />;
  return <SideCard auction={auction}><Price {...auctionPrice(auction)} /></SideCard>;
}

function TimedAuctionCard({ auction }: { auction: PublicListing }) {
  const { listing, display, timeLeft, openingLabel } = useAuction(auction);

  return (
    <SideCard auction={listing}>
      <Price {...display.price} />
      <span className="flex items-center gap-1 leading-tight min-[360px]:mt-1">
        {display.timer === "countdown" && timeLeft ? (
          <>
            <FiClock aria-hidden="true" className="shrink-0 text-amber-300" />
            <span className="sr-only">Time left</span>
            {timeLeft}
          </>
        ) : openingLabel ?? display.headline}
      </span>
    </SideCard>
  );
}

function SideCard({ auction, children }: { auction: PublicListing; children: ReactNode }) {
  const [touching, setTouching] = useState(false);
  const title = listingTitle(auction, { capitalized: true });

  return (
    <Link
      href={`/listing/${auction.id}`}
      className="group relative block overflow-hidden bg-slate-200 focus-visible:outline-none focus-visible:-outline-offset-2"
      onTouchStart={() => setTouching(true)}
      onTouchEnd={() => setTouching(false)}
      onTouchCancel={() => setTouching(false)}
    >
      <AuctionPhoto
        src={auction.coverImage}
        alt={title}
        sizes="(min-width: 1024px) 170px, (min-width: 768px) 25vw, 33vw"
      />
      <span className={clsx("group-hover:invisible group-focus-visible:invisible", touching && "invisible")}>
        <ReserveBadge reserve={reserveBadge(auction)} compact />
      </span>
      <span
        className={clsx(
          "absolute inset-0 flex flex-col items-center justify-center bg-slate-950/70 p-1",
          "text-center text-xs font-medium tabular-nums text-white",
          "group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:transition-opacity",
          "group-focus-visible:ring-2 group-focus-visible:ring-inset group-focus-visible:ring-amber-500",
          touching ? "opacity-100" : "opacity-0",
        )}
      >
        {children}
      </span>
    </Link>
  );
}
