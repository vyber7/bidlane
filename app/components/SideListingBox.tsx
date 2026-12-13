"use client";

import clsx from "clsx";
import Image from "next/image";
import Link from "next/link";
import { CldImage } from "next-cloudinary";
import { useState } from "react";
import { FiClock } from "react-icons/fi";
import useAuction from "@/app/hooks/useAuction";
import { auctionPrice } from "@/domain/auction/auction-lifecycle";
import { DEFAULT_VEHICLE_IMAGE, listingTitle } from "@/domain/listing/listing-display";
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

function LiveAuctionDetails({ auction }: { auction: PublicListing }) {
  const { display, timeLeft } = useAuction(auction);

  return (
    <>
      <Price {...display.price} />
      <span className="flex items-center gap-1 leading-tight min-[360px]:mt-1">
        {display.timer === "countdown" && timeLeft ? (
          <>
            <FiClock aria-hidden="true" className="shrink-0 text-amber-300" />
            <span className="sr-only">Time left</span>
            {timeLeft}
          </>
        ) : display.headline}
      </span>
    </>
  );
}

export default function SideListingBox({ auction }: { auction: PublicListing }) {
  const [touching, setTouching] = useState(false);
  const title = listingTitle(auction, { capitalized: true });
  const image = {
    width: 480,
    height: 360,
    sizes: "(min-width: 1024px) 170px, (min-width: 768px) 25vw, 33vw",
    className: "h-full w-full object-cover",
  };

  return (
    <Link
      href={`/listing/${auction.id}`}
      className="group relative block aspect-[4/3] overflow-hidden bg-slate-200 focus-visible:outline-none focus-visible:-outline-offset-2"
      onTouchStart={() => setTouching(true)}
      onTouchEnd={() => setTouching(false)}
      onTouchCancel={() => setTouching(false)}
    >
      {auction.coverImage ? (
        <CldImage src={auction.coverImage} alt={title} crop="fill" gravity="auto" {...image} />
      ) : (
        <Image src={DEFAULT_VEHICLE_IMAGE} alt={title} {...image} />
      )}
      <span
        className={clsx(
          "absolute inset-0 flex flex-col items-center justify-center bg-slate-950/70 p-1",
          "text-center text-xs font-medium tabular-nums text-white",
          "group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:transition-opacity",
          "group-focus-visible:ring-2 group-focus-visible:ring-inset group-focus-visible:ring-amber-500",
          touching ? "opacity-100" : "opacity-0",
        )}
      >
        {auction.status === "LIVE" ? (
          <LiveAuctionDetails auction={auction} />
        ) : (
          <Price {...auctionPrice(auction)} />
        )}
      </span>
    </Link>
  );
}
