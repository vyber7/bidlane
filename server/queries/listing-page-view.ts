import { cache } from "react";
import { getReadRepositories } from "@/server/platform/read-repositories";
import { auctionSidebarLimit } from "@/domain/auction/auction-inventory";
import { toPublicListing, toSellerListing, type DecodedListing, type PublicListing, type SellerListing } from "@/domain/listing/listing-codec";
import { canRelist, listingCapabilities } from "@/domain/listing/listing-capabilities";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import type { Relisting } from "@/domain/schemas/listing-draft";
import { isApproved, isPublicListing, reviewLabel, type ReviewLabel } from "@/domain/listing/listing-review-rules";
import { transactionHref } from "@/domain/listing/transaction-completion";
import { listingIdSchema } from "@/domain/schemas/common";
import type { BidWithAuthor, CommentWithAuthor, CurrentUser } from "@/domain/types";
import { logger } from "@/server/platform/logger";
import getBids from "./getBids";
import getComments from "./getComments";

// The Listing page view: everything on the Listing page that depends on who
// is looking. It reads one Listing snapshot and derives every answer from the
// Listing capabilities and the Review rules, then reads the Listing's activity,
// its seller and a few related live Auctions, so the page only renders it.

export type ListingPageViewer = Pick<CurrentUser, "id" | "role" | "emailVerified"> | null;

export interface ListingPageView {
  /** The Listing snapshot the view was derived from. */
  listing: DecodedListing;
  /** What the page's Auction view starts from: the public fields, as this viewer sees them. */
  auction: PublicListing;
  /** The signed-in viewer, the same one for every section of the page. */
  viewer: { id: string; emailVerified: boolean } | null;
  sections: {
    statusBar: boolean;
    comments: boolean;
    startForm: boolean;
    /** The seller's Correction fields when the editor applies, otherwise null. */
    editor: SellerListing | null;
  };
  /** The Review panel, shown to the seller and administrators before bidding opens. */
  review: { label: ReviewLabel; copy: string; note: string | null; reviewHref: string | null } | null;
  /** The one link to the transaction handoff, for a participant who has a checklist to complete. */
  transaction: { role: "buyer" | "seller"; href: string } | null;
  /** Absent when ineligible, null when the seller may start a Draft. */
  relisting?: Relisting | null;
  /** The Listing's Bids, highest first. */
  bids: BidWithAuthor[];
  /** The Listing's comments, newest first. */
  comments: CommentWithAuthor[];
  /** Who listed it, or null when the seller's account is gone. */
  seller: { name: string | null; emailVerified: boolean } | null;
  /** Other live Auctions, ending soonest first. */
  related: PublicListing[];
}

async function relatedAuctions(listingId: string) {
  try {
    const listings = await getReadRepositories().listings.liveExcept(listingId, auctionSidebarLimit);
    return listings.map((listing) => toPublicListing(listing));
  } catch (error) {
    logger.error("auctions.live_fetch_failed", error, { listingId });
    return [];
  }
}

/** One Listing snapshot per request, shared by the page view and the page metadata. */
export const findListingSnapshot = cache(async (id: string) =>
  listingIdSchema.safeParse(id).success ? getReadRepositories().listings.find(id) : null);

const reviewCopy = {
  approved: "Your listing is public and the seller can start the auction. Changes will require another review.",
  private: "This listing is visible only to its seller and admins. Admin approval is required before buyers can see it or bidding can open.",
} as const;

/** The Listing page as `viewer` sees it at `now`, or null when they may not see it. */
export async function getListingPageView(id: string, viewer: ListingPageViewer, now = Date.now()): Promise<ListingPageView | null> {
  const listing = await findListingSnapshot(id);
  if (!listing) return null;
  const can = listingCapabilities(listing, viewer, now);
  if (!can.view) return null;

  // Only a viewer who may see the Listing gets anything else read for them.
  const [comments, bids, seller, related, relistings] = await Promise.all([
    getComments(listing.id),
    getBids(listing.id),
    getReadRepositories().sellers.identity(listing.userId),
    relatedAuctions(listing.id),
    canRelist(listing, viewer?.id) ? getNativeRepositories().drafts.relistings(listing.userId, [listing.id]) : null,
  ]);
  const listed = isPublicListing(listing);
  const transaction = can.transactionAccess?.canRead ? can.transactionAccess : null;
  return {
    listing,
    auction: toPublicListing(listing, viewer?.id),
    viewer: viewer && { id: viewer.id, emailVerified: Boolean(viewer.emailVerified) },
    sections: {
      statusBar: listed,
      comments: listed,
      startForm: can.start.allowed,
      editor: can.correct.allowed ? toSellerListing(listing, viewer) : null,
    },
    review: can.seeReviewStatus ? {
      label: reviewLabel(listing),
      copy: listing.scheduleId ? "Bidding will open automatically. Editing the listing cancels the schedule and requires another review."
        : isApproved(listing) ? reviewCopy.approved : reviewCopy.private,
      note: listing.reviewNote || null,
      reviewHref: viewer?.role === "ADMIN" ? `/admin/listings/${listing.id}` : null,
    } : null,
    transaction: transaction && { role: transaction.role, href: transactionHref(listing.id) },
    relisting: relistings ? relistings.get(listing.id) ?? null : undefined,
    bids,
    comments,
    seller,
    related,
  };
}
