import type { AuctionBid, BidStanding, BidWithListing } from "@/domain/types/account";
import { transactionHref } from "@/domain/listing/transaction-completion";
import { listingGroup, transactionAccess } from "@/domain/listing/listing-capabilities";
import { toPublicListing, type PublicListing } from "@/domain/listing/listing-codec";

/**
 * One Bids & Wins row per Auction the user bid on: the Auction, plus the
 * user's highest bid, bid count and most recent bid date. The account query
 * returns bids newest first, which also determines row order.
 */
export function buildBidSummaries(bids: readonly BidWithListing[], userId: string): AuctionBid[] {
  const rows = new Map<string, { listing: BidWithListing["listing"]; highestBid: number; lastBidAt: Date; bidCount: number }>();

  for (const bid of bids) {
    const existing = rows.get(bid.listingId);
    if (existing) {
      existing.highestBid = Math.max(existing.highestBid, bid.amount);
      existing.bidCount += 1;
      continue;
    }
    rows.set(bid.listingId, { listing: bid.listing, highestBid: bid.amount, lastBidAt: bid.createdAt, bidCount: 1 });
  }

  return Array.from(rows.values()).map(({ listing, highestBid, lastBidAt, bidCount }) => ({
    auction: toPublicListing(listing, userId),
    highestBid,
    bidCount,
    lastBidAt: lastBidAt.toISOString(),
  }));
}

/**
 * Where a bidder stands in an Auction at a moment. The single source of a Bids
 * & Wins row's standing, used on first render and after every Real-time update.
 */
export function bidStanding(auction: PublicListing, userId: string, now: number): BidStanding {
  return {
    status: auction.status,
    result: auction.result,
    group: listingGroup(auction, now),
    currentBid: auction.currentBid,
    auctionEndsAt: auction.auctionEndsAt?.toISOString() ?? null,
    isHighestBidder: auction.highestBidderId === userId,
    completionHref: transactionAccess(auction, userId)?.role === "buyer" ? transactionHref(auction.id) : null,
  };
}
