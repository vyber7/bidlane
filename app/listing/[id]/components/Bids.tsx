"use client";

import RestrictionNotice from "@/app/components/RestrictionNotice";
import type { Restriction } from "@/domain/schemas/sanction";
import { listingTitle } from "@/domain/listing/listing-display";
import LocalTime from "@/app/components/LocalTime";
import Link from "next/link";
import {
  formatAmount,
  formatPrice,
  formatDisplayName,
} from "@/domain/utils/format";
import { useAuctionView } from "@/app/context/AuctionContext";
import BidForm from "./BidForm";
import type { Relisting } from "@/domain/schemas/listing-draft";
import RelistVehicle from "@/app/components/RelistVehicle";

interface BidsProps {
  restriction?: Restriction;
  sellerName?: string | null;
  emailVerified?: boolean;
  relisting?: Relisting | null;
}

const Bids: React.FC<BidsProps> = ({ restriction, sellerName, emailVerified = false, relisting }) => {
  const { listing, bids, viewerId, display } = useAuctionView();
  const { price, result } = display;
  const highestBidderName = formatDisplayName(
    bids.find((item) => item.userId === listing.highestBidderId)?.user.name,
    "Bidder",
  );

  // Before bidding opens there is nothing to show; the panel appears as soon as the Auction starts.
  if (display.group === "upcoming") return null;

  return (
    <div
      id="bids"
      className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8"
    >
      <h2 className="pb-2 md:pb-4 text-lg font-bold">
        {listingTitle(listing, { capitalized: true })}
      </h2>
      <div className="flex flex-col md:flex-row gap-2 lg:gap-4 md:justify-between pb-2 md:pb-4">
        <div className="md:w-1/2 w-full flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-100 p-4 gap-2 text-sm md:text-base">
          {display.tone === "sold" ? (
            <p className="text-green-600 font-bold">
              Sold to {highestBidderName}, congratulations!
            </p>
          ) : result ? (
            <div>
              <p className="font-semibold">{result}</p>
              {price.amount !== null && <p>{price.label}</p>}
            </div>
          ) : (
            <p>
              {price.label}{" "}
              <span className="font-semibold">
                {listing.highestBidderId ? highestBidderName : ""}
              </span>
            </p>
          )}
          <div className="font-bold text-4xl sm:text-5xl tracking-tight tabular-nums">
            {price.amount !== null ? (
              <span>{formatPrice(price.amount)}</span>
            ) : (
              <span>—</span>
            )}
          </div>
        </div>

        <dl className="md:w-1/2 w-full flex flex-col gap-2 text-sm">
          <div className="flex justify-start">
            <dt className="w-1/4">Seller</dt>
            <dd className="font-semibold">
              {formatDisplayName(sellerName, "Seller")}
            </dd>
          </div>
          <div className="flex justify-start">
            <dt className="w-1/4">
              {display.group === "results" ? "Ended" : "Ending"}
            </dt>
            <dd className="font-semibold tabular-nums">
              {listing.auctionEndsAt ? (
                <LocalTime date={listing.auctionEndsAt} />
              ) : (
                "To be announced"
              )}
            </dd>
          </div>
          <div className="flex justify-start">
            <dt className="w-1/4">Views</dt>
            <dd className="font-semibold tabular-nums">
              {formatAmount(listing.views)}
            </dd>
          </div>
          <div className="flex justify-start">
            <dt className="w-1/4">Watching</dt>
            <dd className="font-semibold tabular-nums">
              {formatAmount(listing.watcherCount)}
            </dd>
          </div>
          <div className="flex justify-start">
            <dt className="w-1/4">Bids</dt>
            <dd className="font-semibold tabular-nums">
              {formatAmount(bids.length)}
            </dd>
          </div>
        </dl>
      </div>
      {display.group === "live" &&
        (display.action === null || display.timer === "closing") &&
        display.message && (
          <p className="mt-2 text-sm text-slate-500">{display.message}</p>
        )}
      {relisting !== undefined && viewerId === listing.userId && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
          <p className="max-w-md text-sm text-slate-600">
            {relisting?.publishedListingId ? "You’ve submitted this vehicle for another auction."
              : "Review your vehicle details, photos and reserve in a private draft before submitting for approval."}
          </p>
          <RelistVehicle listingId={listing.id} existing={relisting} />
        </div>
      )}
      {viewerId && listing.userId !== viewerId ? (
        restriction && display.group === "live" ? (
          <RestrictionNotice restriction={restriction} />
        ) : (
          <BidForm key={`${listing.id}:${viewerId}`} emailVerified={emailVerified} />
        )
      ) : !viewerId && display.action === "place-bid" ? (
        <>
          <hr />
          <div className="mt-6 text-center">
            <Link
              href={{
                pathname: "/signin",
                query: { callbackUrl: `/listing/${listing.id}#bids` },
              }}
              className="inline-block rounded-lg bg-amber-400 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500"
            >
              Sign In to Bid
            </Link>
          </div>
        </>
      ) : null}
    </div>
  );
};

export default Bids;
