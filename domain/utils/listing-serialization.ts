import { publicListingSnapshot, type PublicListing } from "@/domain/listing/listing-codec";
import type { ListingEvent } from "@/domain/types/auction-events";

export function serializeListing(listing: PublicListing): ListingEvent {
  return {
    ...publicListingSnapshot(listing),
    createdAt: listing.createdAt.toISOString(),
    updatedAt: listing.updatedAt?.toISOString() ?? null,
    lastCommentAt: listing.lastCommentAt?.toISOString() ?? null,
    auctionStartsAt: listing.auctionStartsAt?.toISOString() ?? null,
    auctionEndsAt: listing.auctionEndsAt?.toISOString() ?? null,
  };
}

export function deserializeListing(listing: ListingEvent): PublicListing {
  return publicListingSnapshot({
    ...listing,
    createdAt: new Date(listing.createdAt),
    updatedAt: listing.updatedAt === null ? null : new Date(listing.updatedAt),
    lastCommentAt: listing.lastCommentAt === null ? null : new Date(listing.lastCommentAt),
    auctionStartsAt: listing.auctionStartsAt === null ? null : new Date(listing.auctionStartsAt),
    auctionEndsAt: listing.auctionEndsAt === null ? null : new Date(listing.auctionEndsAt),
  });
}
