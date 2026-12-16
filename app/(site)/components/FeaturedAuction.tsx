"use client";

import { listingTitle } from "@/domain/listing/listing-display";
import type { PublicListing } from "@/domain/listing/listing-codec";
import Link from "next/link";
import AuctionPhoto from "@/app/components/AuctionPhoto";
import { FiArrowUpRight, FiCamera } from "react-icons/fi";
import useAuction from "@/app/hooks/useAuction";
import WatchAuctionButton from "./WatchAuctionButton";
import { formatAmount, formatPrice } from "@/domain/utils/format";

export default function FeaturedAuction({ listing: initialListing, currentUserId, photoPriority = "high" }: {
  listing: PublicListing;
  currentUserId?: string | null;
  photoPriority?: "high" | "low" | "off";
}) {
  const { listing, display, timeLeft, openingLabel } = useAuction(initialListing, { viewerId: currentUserId });
  const title = listingTitle(listing);
  const href = `/listing/${listing.id}`;
  const image = listing.coverImage || listing.images[0];
  const upcoming = display.group === "upcoming";
  const ended = display.group === "results";
  const { label: bidLabel, amount } = display.price;
  const showWatchButton = display.action === "watch";
  const statusLine = display.timer === "closing" ? display.message
    : display.timer === "countdown" ? timeLeft ? `${timeLeft} left` : "Live bidding"
    : openingLabel ?? display.result;

  return (
    <article aria-label={`Featured vehicle: ${title}`} className="group relative isolate flex aspect-auction w-full flex-col rounded-xl bg-slate-900">
      {image && photoPriority !== "off" && (
        <div className="absolute inset-0 -z-10 overflow-hidden rounded-xl">
          <AuctionPhoto
            src={image}
            alt=""
            sizes="(min-width: 1152px) 612px, (min-width: 768px) 54vw, 100vw"
            loading="eager"
            fetchPriority={photoPriority}
            className="h-full motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-[1.02]"
          />
        </div>
      )}
      <div className="m-3 flex items-center gap-2 self-start rounded-full bg-slate-950/90 px-3 py-1.5 text-xs font-semibold">
        {display.tone === "live" && <span className="h-2 w-2 rounded-full bg-amber-400" />}
        <span aria-hidden="true">{display.headline === "Live auction" ? "Live" : display.headline}</span>
        {display.reserve && <span className="border-l border-white/30 pl-2 text-amber-300">{display.reserve.label}</span>}
      </div>
      {!image && (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-slate-400">
          <FiCamera size={28} aria-hidden="true" />Photos coming soon
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-b-xl bg-gradient-to-b from-transparent via-slate-950/70 via-[3rem] to-slate-950/95 px-3 pb-3 pt-12 sm:px-4 sm:pb-4 lg:gap-x-4 lg:px-5 lg:pb-5">
        <div className={ended ? "min-w-0 basis-full lg:flex-1" : "min-w-0 flex-1"}>
          <h2 className="break-words text-xl font-bold leading-tight tracking-tight sm:text-2xl">
            <Link href={href} className="after:absolute after:inset-0 after:z-10 group-hover:text-amber-300 focus-visible:text-amber-300 focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-offset-4 focus-visible:after:outline-amber-400">
              {title}
            </Link>
          </h2>
          <p className="mt-1 break-words text-xs text-slate-200 sm:text-sm">
            {formatAmount(listing.miles)} miles · {listing.location}
          </p>
        </div>

        <p aria-live="polite" aria-atomic="true" className="sr-only">
          {`${title}: ${display.headline}.${upcoming && !openingLabel ? "" : ` ${bidLabel} ${amount === null ? "not yet set" : formatPrice(amount)}.`}`}
        </p>
        {(!upcoming || openingLabel) && (
          <div className={`text-xs tabular-nums text-slate-200 ${ended ? "lg:text-right" : "text-right"}`}>
            <p aria-hidden="true">
              {bidLabel} <strong className="block text-lg text-white lg:ml-1 lg:inline">{amount === null ? "—" : formatPrice(amount)}</strong>
            </p>
            <p className="mt-1 font-semibold text-amber-400">{statusLine}</p>
          </div>
        )}
        {showWatchButton ? (
          <div className="relative z-20">
            <WatchAuctionButton key={listing.id} listing={listing} currentUserId={currentUserId} />
          </div>
        ) : (upcoming || ended) && (
          <span aria-hidden="true" className="inline-flex min-h-11 items-center gap-1 text-xs font-semibold group-hover:text-amber-300 sm:text-sm">
            {upcoming ? "View Your Listing" : "View Result"} <FiArrowUpRight size={17} />
          </span>
        )}
      </div>
    </article>
  );
}
