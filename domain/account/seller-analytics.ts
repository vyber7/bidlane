import { auctionGroup, auctionPrice } from "@/domain/auction/auction-lifecycle";
import type { DecodedListing } from "@/domain/listing/listing-codec";
import { listingTitle } from "@/domain/listing/listing-display";
import { isPublicListing, reviewLabel } from "@/domain/listing/listing-review-rules";

type AnalyticsListing = Pick<DecodedListing,
  "id" | "userId" | "year" | "make" | "model" | "coverImage" | "status" | "result" |
  "reviewStatus" | "currentBid" | "startingBid" | "views" | "seenIds" | "watchersIds"
>;

export type ListingActivity = { count: number; authors: string[] };

// A watch can start on an inventory card without a Listing view. Only viewers
// who actually opened this Listing belong on either side of the rate.
export function listingAnalytics(listing: AnalyticsListing, bids?: ListingActivity, comments?: ListingActivity) {
  const viewers = new Set(listing.seenIds);
  viewers.delete(listing.userId);
  const participants = new Set([...listing.watchersIds, ...(bids?.authors ?? []), ...(comments?.authors ?? [])]);
  let engaged = 0;
  for (const viewer of viewers) if (participants.has(viewer)) engaged++;

  // Explicit projection: no viewer, watcher or participant identities leave the server.
  return {
    id: listing.id,
    title: listingTitle(listing, { capitalized: true }),
    coverImage: listing.coverImage,
    group: auctionGroup(listing),
    review: isPublicListing(listing) ? null : reviewLabel(listing),
    price: auctionPrice(listing),
    views: listing.views,
    watchers: listing.watchersIds.length,
    bids: bids?.count ?? 0,
    bidders: bids?.authors.length ?? 0,
    comments: comments?.count ?? 0,
    viewers: viewers.size,
    engaged,
  };
}

export type ListingAnalytics = ReturnType<typeof listingAnalytics>;

export function analyticsTotals(listings: readonly ListingAnalytics[]) {
  const totals = { views: 0, watchers: 0, bids: 0, bidders: 0, comments: 0, viewers: 0, engaged: 0 };
  for (const listing of listings) {
    totals.views += listing.views;
    totals.watchers += listing.watchers;
    totals.bids += listing.bids;
    totals.bidders += listing.bidders;
    totals.comments += listing.comments;
    totals.viewers += listing.viewers;
    totals.engaged += listing.engaged;
  }
  return totals;
}

// Sum the counts before dividing so a quiet Listing and a busy one have
// weight proportional to their audiences. No recorded viewers means no rate.
export function engagementRate({ viewers, engaged }: Pick<ListingAnalytics, "viewers" | "engaged">) {
  return viewers ? engaged / viewers : null;
}
