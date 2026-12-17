import type { Listing } from "@/domain/types/database";
import type { BidEvent, CommentEvent } from "@/domain/types/auction-events";
import { decodeListing, toPublicListing, toSellerListing } from "@/domain/listing/listing-codec";

export const auctionNow = new Date("2026-10-14T12:00:00.000Z");

export function makePublicListing(overrides: Partial<Listing> = {}, viewerId?: string | null) {
  return toPublicListing(decodeListing(makeListing(overrides)), viewerId);
}

export function makeSellerListing(overrides: Partial<Listing> = {}) {
  const listing = decodeListing(makeListing(overrides));
  return toSellerListing(listing, { id: listing.userId });
}

export function makeListing(overrides: Partial<Listing> = {}): Listing {
  return {
    id: "abcdef0123456789abcdef01",
    userId: "seller",
    year: 2020,
    make: "Porsche",
    model: "911",
    miles: 10000,
    images: [],
    location: "New York",
    description: "Test vehicle",
    transmission: null,
    drivetrain: null,
    titleStatus: null,
    serviceHistory: null,
    modifications: null,
    knownFlaws: null,
    vin: null,
    vehicleRecords: null,
    reservePrice: null,
    createdAt: auctionNow,
    updatedAt: auctionNow,
    lastCommentAt: null,
    views: 1,
    coverImage: null,
    scheduleId: null,
    startingSoonReminderAt: null,
    auctionStartsAt: new Date(auctionNow.getTime() - 3600000),
    auctionEndsAt: new Date(auctionNow.getTime() + 60000),
    finalizedAt: null,
    endingSoonReminderAt: null,
    status: "LIVE",
    result: null,
    handoffFailedAt: null,
    handoffFailureCategory: null,
    completionReminderDueAt: null,
    completionReminderClaimedFor: null,
    paymentBuyerConfirmedAt: null,
    paymentSellerConfirmedAt: null,
    paperworkBuyerConfirmedAt: null,
    paperworkSellerConfirmedAt: null,
    pickupBuyerConfirmedAt: null,
    pickupSellerConfirmedAt: null,
    reviewStatus: null,
    reviewRevision: 0,
    reviewNote: null,
    lastCorrectionKey: null,
    lastCorrectionDigest: null,
    lastCorrectionRevision: null,
    isFeatured: false,
    startingBid: 10000,
    currentBid: null,
    bidIncrement: 500,
    biddersIds: [],
    highestBidderId: null,
    seenIds: [],
    watchersIds: [],
    commentsIds: [],
    commenterIds: [],
    ...overrides,
  };
}

export function makeBid(overrides: Partial<BidEvent> = {}): BidEvent {
  return {
    id: "bid-1",
    listingId: makeListing().id,
    userId: "buyer",
    amount: 12000,
    createdAt: auctionNow.toISOString(),
    user: { name: "Buyer" },
    ...overrides,
  };
}

export function makeComment(overrides: Partial<CommentEvent> = {}): CommentEvent {
  return {
    id: "comment-1",
    listingId: makeListing().id,
    body: "Service history?",
    image: null,
    createdAt: auctionNow.toISOString(),
    user: { name: "Buyer" },
    ...overrides,
  };
}
