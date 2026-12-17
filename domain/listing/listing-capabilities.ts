import type { DecodedListing } from "./listing-codec";
import { auctionGroup, auctionPhase, type AuctionGroup } from "@/domain/auction/auction-lifecycle";
import { soldAuction } from "./transaction-completion";
import { isApproved, isPublicListing } from "./listing-review-rules";

// Listing capabilities: what a viewer may do with a Listing right now, and
// its Auction group. Commands guard with these answers and
// pages render from them, so no caller re-derives a rule from the stored
// status. Free of server, database and React dependencies so every layer can
// use it. See GLOSSARY.md for the phase and Review terms.

/** Who is asking. Nobody when signed out. */
export type Viewer = { id: string; role?: string | null } | null | undefined;

export type CapabilityRefusal = "not-seller" | "not-admin" | "own-listing" | "not-upcoming" | "not-approved";
/** Whether the viewer may do something, and if not, why. */
export type Capability<Reason extends CapabilityRefusal = CapabilityRefusal> =
  | { allowed: true }
  | { allowed: false; reason: Reason };

/** A seller without a distinct buyer can see the Result but has no Handoff. */
export type TransactionAccess = {
  role: "buyer" | "seller";
  canRead: boolean;
  canReport: boolean;
  canComplete: boolean;
};

export interface ListingCapabilities {
  /** Start the Auction. */
  start: Capability<"not-seller" | "not-upcoming" | "not-approved">;
  /** Make a Correction, including uploading a file for the Listing. */
  correct: Capability<"not-seller" | "not-upcoming">;
  /** Record a Review decision. */
  review: Capability<"not-admin" | "own-listing" | "not-upcoming">;
  /** See the Listing at all. */
  view: boolean;
  /** See the Listing's Review state on the listing page. */
  seeReviewStatus: boolean;
  transactionAccess: TransactionAccess | null;
  group: AuctionGroup;
}

export type CapabilityListing = TransactionListing & Pick<DecodedListing,
  "reviewStatus" |
  "scheduleId" | "auctionStartsAt" | "auctionEndsAt" | "startingBid" | "currentBid" | "bidIncrement"
>;

const allowed = { allowed: true } as const;
const refused = <Reason extends CapabilityRefusal>(reason: Reason) => ({ allowed: false, reason }) as const;

export function listingCapabilities(listing: CapabilityListing, viewer: Viewer, now: number): ListingCapabilities {
  const phase = auctionPhase(listing, now);
  const upcoming = phase.phase === "upcoming";
  const seller = Boolean(viewer && viewer.id === listing.userId);
  const admin = viewer?.role === "ADMIN";

  // Once the promised opening arrives, a slow job must not give the seller
  // an extra window to change the vehicle or its bidding terms.
  const due = listing.scheduleId && listing.auctionStartsAt && listing.auctionStartsAt.getTime() <= now;
  const correct = !seller ? refused("not-seller") : !upcoming || due ? refused("not-upcoming") : allowed;
  return {
    start: !correct.allowed ? correct : !isApproved(listing) ? refused("not-approved") : allowed,
    correct,
    review: !admin ? refused("not-admin") : !upcoming ? refused("not-upcoming") : seller ? refused("own-listing") : allowed,
    view: canViewListing(listing, viewer),
    seeReviewStatus: upcoming && (seller || admin),
    transactionAccess: transactionAccess(listing, viewer?.id),
    group: auctionGroup(listing),
  };
}

/**
 * Who may see a Listing: everyone once it is public, and before that only its
 * seller and administrators. Needs no clock, so callers holding only the
 * stored status can use it too.
 */
export function canViewListing(listing: Pick<DecodedListing, "userId" | "status" | "reviewStatus">, viewer: Viewer) {
  return isPublicListing(listing) || Boolean(viewer && (viewer.id === listing.userId || viewer.role === "ADMIN"));
}

type TransactionListing = Pick<DecodedListing, "userId" | "status" | "result" | "highestBidderId"> &
  Partial<Pick<DecodedListing, "handoffFailedAt">>;

/** Only the original seller may Relist after an Unsold Result or a Failed handoff. */
export function canRelist(listing: TransactionListing, viewerId?: string | null) {
  if (viewerId !== listing.userId || listing.status !== "ENDED") return false;
  return listing.result === "RESERVE_NOT_MET" ||
    Boolean(listing.handoffFailedAt && transactionAccess(listing, viewerId)?.canRead);
}

/** Failure freezes progress while leaving the shared history and reporting available. */
export function transactionAccess(listing: TransactionListing, viewerId: string | null | undefined): TransactionAccess | null {
  if (!viewerId || listing.status !== soldAuction.status || listing.result !== soldAuction.result) return null;
  const buyerId = listing.highestBidderId !== listing.userId ? listing.highestBidderId : null;
  const role = viewerId === listing.userId ? "seller" : viewerId === buyerId ? "buyer" : null;
  if (!role) return null;
  const participant = Boolean(buyerId);
  return { role, canRead: participant, canReport: participant, canComplete: participant && !listing.handoffFailedAt };
}
