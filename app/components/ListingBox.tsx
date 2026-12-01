"use client";

import Image from "next/image";
import Link from "next/link";
import { GoStar, GoStarFill } from "react-icons/go";
import Title from "./Title";
import NoReserveBadge from "./NoReserveBadge";
import { GrEdit } from "react-icons/gr";
import { FaRegClock } from "react-icons/fa";
import { useId } from "react";
import type { PublicListing } from "@/domain/listing/listing-codec";
import useAuction from "../hooks/useAuction";
import { capitalize, formatAmount, formatPrice } from "@/domain/utils/format";
import { clsx } from "clsx";
import { CldImage } from "next-cloudinary";
import useWatchlist from "../hooks/useWatchlist";
import { useAnnouncePriceChange } from "@/app/context/InventoryAnnouncements";

interface ListingBoxProps {
  listing: PublicListing;
  currentUserId?: string | null;
}

const ListingBox: React.FC<ListingBoxProps> = ({ listing: initialListing, currentUserId }) => {
  const { listing, display, remainingMs, timeLeft } = useAuction(initialListing, { viewerId: currentUserId });
  const titleId = useId();
  const title = `${listing.year} ${capitalize(listing.make)} ${capitalize(listing.model)}`;
  const href = `/listing/${listing.id}`;
  const isOwner = listing.userId === currentUserId;
  const { price } = display;
  useAnnouncePriceChange(
    `${title}: ${price.label} ${price.amount === null ? "to be announced" : formatPrice(price.amount)}.`,
    price.amount,
  );
  const { watching, isUpdating, toggle } = useWatchlist({
    listingId: listing.id,
    userId: currentUserId,
    initialWatching: listing.isWatching,
  });

  return (
    <div className="flex h-full flex-wrap justify-between">
      <Link className="min-w-0 flex-1 focus-visible:outline-offset-[-2px]" href={href}>
        <Title id={titleId}>{title}</Title>
      </Link>
      {display.action === "edit-listing" && (
        <Link
          href={`${href}#edit-listing`}
          aria-label={`Edit listing for ${title}`}
          className="flex items-center px-3 text-sm hover:bg-slate-100 focus-visible:outline-offset-[-2px]"
        >
          <GrEdit aria-hidden="true" />
        </Link>
      )}
      {!isOwner && (
        <button
          type="button"
          className="flex items-center px-3 text-xl focus-visible:outline-offset-[-2px] motion-safe:transition-transform motion-safe:hover:scale-110 aria-disabled:cursor-wait aria-disabled:opacity-40 aria-disabled:hover:scale-100"
          onClick={toggle}
          aria-disabled={isUpdating || undefined}
          aria-pressed={watching}
          aria-label={`Watch ${title}`}
        >
          {watching ? (
            <GoStarFill aria-hidden="true" className="text-yellow-500" />
          ) : (
            <GoStar aria-hidden="true" className="text-yellow-500" />
          )}
        </button>
      )}

      <div className="flex flex-col w-full">
        <div className="relative">
          <Link className="block w-full" href={href} tabIndex={-1} aria-hidden="true">
            {listing.coverImage ? (
              <CldImage
                src={listing.coverImage}
                width={400}
                height={250}
                alt=""
                className="aspect-[16/10] w-full object-cover"
                loading="lazy"
                sizes="(min-width: 1024px) 350px, (min-width: 640px) 50vw, 100vw"
                crop="fill"
              />
            ) : (
              <Image
                src="/images/default-vehicle-image.png"
                alt=""
                width={400}
                height={250}
                className="aspect-[16/10] w-full object-cover"
                loading="lazy"
                sizes="(min-width: 1024px) 350px, (min-width: 640px) 50vw, 100vw"
              />
            )}
          </Link>
          {listing.isNoReserve && (
            <span className="pointer-events-none absolute left-3 top-3 z-10">
              <NoReserveBadge isNoReserve={listing.isNoReserve} />
            </span>
          )}
        </div>
        <div className="flex min-h-10 items-center justify-between bg-slate-950 px-3 py-2 text-xs font-medium text-white">
          {display.bucket === "upcoming" ? (
            <div>{display.headline}</div>
          ) : display.bucket === "results" ? (
            <div>
              {price.label}{price.amount !== null && <> <b className="tabular-nums">{formatPrice(price.amount)}</b></>}
            </div>
          ) : (
            <>
              {display.timer === "closing" ? (
                <div>{display.message}</div>
              ) : (
                <div className="flex items-center gap-2">
                  <FaRegClock aria-hidden="true" />
                  <span
                    className={clsx(
                      "tabular-nums",
                      remainingMs !== null && remainingMs < 3 * 60 * 60 * 1000 ? "text-red-400" : "",
                    )}
                  >
                    {timeLeft}
                  </span>
                </div>
              )}
              <span>
                {price.label}{" "}
                <b className="tabular-nums">{price.amount !== null ? formatPrice(price.amount) : "To be announced"}</b>
              </span>
            </>
          )}
        </div>
      </div>
      <div className="flex w-full flex-col px-3 py-3 text-sm leading-5 text-slate-600">
        <p className="line-clamp-2">{listing.description}</p>
        <span className="mt-2 block break-words text-xs font-medium text-slate-600">{formatAmount(listing.miles)}&nbsp;miles · {listing.location}</span>
      </div>
    </div>
  );
};

export default ListingBox;
