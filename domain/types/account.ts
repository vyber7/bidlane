import type { ProblemReport } from "@/domain/listing/problem-report";
import type { CompletionFields, TransactionCompletion } from "@/domain/listing/transaction-completion";
import type { PublicListing } from "@/domain/listing/listing-codec";
import type { Bid, Listing } from "@/domain/types/database";

/** A bid with its Listing, as the account bid summaries read it. */
export type BidWithListing = Bid & { listing: Listing };

/** A Sold Listing with its seller and buyer contacts, as the account shipments read it. */
export type SoldListing = Pick<Listing, "id" | "status" | "result" | "userId" | "highestBidderId" | "year" | "make" | "model" | "location" | "coverImage" | "currentBid" | "startingBid" | "auctionEndsAt" | "updatedAt" | "createdAt" | "handoffFailedAt"> & CompletionFields & {
  user: { name: string | null; email: string | null };
  highestBidder: { name: string | null; email: string | null } | null;
};

/** Which of a user's notifications to mark read: specific ones, or all up to a moment. */
export type NotificationReadScope = { ids: string[] } | { before: Date };

/** A Bids & Wins row: the Auction once, plus the bidder's own history in it. */
export type AuctionBid = {
  /** The Auction as loaded, which the dashboard follows through Real-time updates. */
  auction: PublicListing;
  highestBid: number;
  bidCount: number;
  lastBidAt: string;
};

/** Where a bidder stands in an Auction, derived from the Auction view. */
export type BidStanding = {
  status: string;
  result: string | null;
  currentBid: number | null;
  auctionEndsAt: string | null;
  isHighestBidder: boolean;
  /** The transaction handoff, for the Auction's winning buyer. */
  completionHref: string | null;
};

export const notificationKinds = ["bid", "auction", "comment", "review", "result", "start", "completion", "search", "report"] as const;
export type NotificationKind = (typeof notificationKinds)[number];
export function isNotificationKind(value: unknown): value is NotificationKind {
  return notificationKinds.some((kind) => kind === value);
}

export type AccountNotification = {
  id: string;
  kind: NotificationKind;
  title: string;
  message: string;
  createdAt: string;
  readAt: string | null;
  href: string;
  actionLabel: string;
  tone: "success" | "warning" | "neutral";
};

export type NotificationSummary = { userId: string; unreadCount: number };

export type NotificationFeed = {
  items: AccountNotification[];
  total: number;
  unreadCount: number;
  nextCursor: string | null;
};

export type ShipmentTransaction = {
  id: string;
  year: number;
  make: string;
  model: string;
  location: string;
  coverImage: string | null;
  price: number;
  soldAt: string;
  role: "buyer" | "seller";
  contactName: string;
  contactEmail: string | null;
  failed: boolean;
  completion: TransactionCompletion | null;
  reports?: ProblemReport[];
};
