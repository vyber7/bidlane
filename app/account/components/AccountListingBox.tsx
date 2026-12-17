"use client";

import { listingTitle } from "@/domain/listing/listing-display";
import Link from "next/link";
import { GoTrash } from "react-icons/go";
import ReserveBadge from "@/app/components/ReserveBadge";
import AuctionPhoto from "@/app/components/AuctionPhoto";
import type { PublicListing, SellerListing } from "@/domain/listing/listing-codec";
import type { ReviewLabel } from "@/domain/listing/listing-review-rules";
import { formatAmount, formatPrice } from "@/domain/utils/format";
import clsx from "clsx";
import { FiArrowUpRight, FiClock, FiEye, FiMapPin } from "react-icons/fi";
import useAuction from "@/app/hooks/useAuction";
import type { AuctionDisplay } from "@/domain/auction/auction-display";
import { transactionHref } from "@/domain/listing/transaction-completion";
import { transactionAccess } from "@/domain/listing/listing-capabilities";
import type { Relisting } from "@/domain/schemas/listing-draft";
import RelistVehicle from "@/app/components/RelistVehicle";

const chipClasses: Record<AuctionDisplay["tone"], string> = {
  live: "bg-red-50 text-red-700 ring-red-100",
  upcoming: "bg-blue-50 text-blue-700 ring-blue-100",
  sold: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  neutral: "bg-gray-100 text-gray-600 ring-gray-200",
};

/** A seller's own Listing, with its Review label worked out on the server. */
export type AccountListing = SellerListing & { reviewLabel: ReviewLabel; relisting?: Relisting | null };

interface AccountListingBoxProps {
  listing: PublicListing & Partial<Pick<AccountListing, "reviewLabel" | "reviewNote" | "relisting">>;
  currentUserId?: string | null;
  uploaded: boolean;
  /** Removes a watched Listing from the Watchlist; the dashboard owns undo. */
  onRemove?: () => void;
}

const AccountListingBox: React.FC<AccountListingBoxProps> = ({
  listing: initialListing,
  currentUserId,
  uploaded,
  onRemove,
}) => {
  const { listing, display, timeLeft, openingLabel } = useAuction(initialListing, { viewerId: currentUserId });
  const transaction = uploaded ? transactionAccess(listing, currentUserId) : null;
  const { label: amountLabel, amount } = display.price;
  const relisting = uploaded && listing.userId === currentUserId ? listing.relisting : undefined;

  return (
    <article className="p-4 transition-colors hover:bg-gray-50 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row">
        <Link
          className="relative w-full shrink-0 self-start overflow-hidden rounded-lg bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900 sm:w-52"
          href={`/listing/${listing.id}`}
        >
          <AuctionPhoto
            src={listing.coverImage}
            alt={listingTitle(listing)}
            sizes="(min-width: 640px) 208px, calc(100vw - 50px)"
            className="hover:opacity-90 motion-safe:transition-transform motion-safe:duration-300 motion-safe:hover:scale-105"
          />
          <ReserveBadge reserve={display.reserve} />
        </Link>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                {uploaded && display.group === "upcoming" && listing.reviewLabel && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800">{listing.reviewLabel}</span>}
                <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ring-inset ${chipClasses[display.tone]}`}>
                  {display.headline}
                </span>
                <span className="flex items-center gap-1 text-xs tabular-nums text-gray-600">
                  <FiEye aria-hidden="true" /> <span className="sr-only">Views:</span> {formatAmount(listing.views)}
                </span>
              </div>
              <Link href={`/listing/${listing.id}`} className="hover:underline">
                <h3 className="truncate text-lg font-bold text-gray-950 sm:text-xl">
                  {listingTitle(listing)}
                </h3>
              </Link>
              <p className="mt-1 flex items-center gap-1 text-sm text-gray-500">
                <FiMapPin aria-hidden="true" className="shrink-0" /> <span className="min-w-0 truncate">{listing.location}</span>
              </p>
            </div>
            {!uploaded && onRemove && (
              <button
                type="button"
                className="shrink-0 rounded-lg p-2 text-gray-600 transition-colors hover:bg-red-50 hover:text-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900"
                onClick={onRemove}
                aria-label={`Remove ${listingTitle(listing)} from Watchlist`}
                title="Remove from Watchlist"
              >
                <GoTrash aria-hidden="true" />
              </button>
            )}
          </div>

          <p className="mt-3 line-clamp-1 text-sm text-gray-600">
            {listing.description}
          </p>
          {uploaded && listing.reviewNote && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-amber-800">{listing.reviewNote}</p>}

          <div className="mt-4 flex flex-wrap items-end justify-between gap-4 border-t border-gray-100 pt-3">
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <div>
                <p className="text-xs text-gray-500">{display.result && amount === null ? "Result" : amountLabel}</p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-gray-950">
                  {amount !== null ? formatPrice(amount) : display.result ?? "No bids yet"}
                </p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Mileage</p>
                <p className="mt-0.5 text-sm font-bold tabular-nums text-gray-950">
                  {formatAmount(listing.miles)} mi
                </p>
              </div>
              {openingLabel && <p className="flex items-center gap-1 text-sm font-semibold tabular-nums text-amber-900"><FiClock aria-hidden="true" /> {openingLabel}</p>}
              {display.group === "live" && (
                <div className="hidden sm:block">
                  <p className="text-xs text-gray-500">Time left</p>
                  <p
                    className={clsx(
                      "mt-0.5 flex items-center gap-1 text-sm font-bold tabular-nums",
                      display.timer === "closing" ? "text-red-600" : "text-gray-950"
                    )}
                  >
                    <FiClock aria-hidden="true" /> {display.timer === "closing" ? display.message : timeLeft || "Calculating…"}
                  </p>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <Link
                href={transaction?.canRead ? transactionHref(listing.id) : `/listing/${listing.id}`}
                className="inline-flex items-center gap-1 text-sm font-bold text-gray-950 hover:underline"
              >
                {transaction?.canRead ? "Complete Transaction" : "View Listing"} <FiArrowUpRight aria-hidden="true" />
              </Link>
              {relisting !== undefined && <RelistVehicle listingId={listing.id} existing={relisting} />}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
};

export default AccountListingBox;
