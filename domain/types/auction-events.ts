import type { PublicListing } from "@/domain/listing/listing-codec";
import type { BidWithAuthor, CommentWithAuthor } from ".";

export type BidEvent = Omit<BidWithAuthor, "createdAt"> & {
  createdAt: string;
  /** Absent on replays of bids accepted before the reserve badge was introduced. */
  isReserveMet?: boolean;
};
export type CommentEvent = Omit<CommentWithAuthor, "createdAt"> & { createdAt: string };

export interface AuctionStartedEvent {
  auctionStartsAt: string;
  auctionEndsAt: string;
  startingBid: number;
  bidIncrement: number;
}

export interface AuctionEndedEvent {
  auctionEndsAt: string;
  result: "SOLD" | "RESERVE_NOT_MET";
}

export interface AuctionEndTimeEvent {
  newEndTime: string;
}

export interface AcceptedBidResponse {
  bid: BidEvent;
  currentBid: number;
  auctionEndsAt: string;
}

export interface CommentResponse {
  comment: CommentEvent;
}

export type ListingEvent = Omit<PublicListing,
  "createdAt" | "updatedAt" | "lastCommentAt" | "auctionStartsAt" | "auctionEndsAt"
> & {
  createdAt: string;
  updatedAt: string | null;
  lastCommentAt: string | null;
  auctionStartsAt: string | null;
  auctionEndsAt: string | null;
};

export interface WatchlistResponse {
  listingId: string;
  watching: boolean;
}

/** One change to a user's Watchlist: the Listing's snapshot and whether the user now watches it. */
export interface WatchlistUpdateEvent {
  listing: ListingEvent;
  watching: boolean;
}

export interface WatcherCountEvent {
  listingId: string;
  watcherCount: number;
}
