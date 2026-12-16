// The stored predicates behind the Listing capabilities. Each one is the
// database half of a capability in domain/listing/listing-capabilities: a
// guarded write matches exactly the stored Listings whose capability allows
// the action, which the Listing-authoring integration test checks for every
// stored shape. Repositories build their guarded Listing writes only from
// these predicates, and the predicates only from the public-Listing and
// Upcoming filters, so a rule changes in one place.

import { Long, ObjectId } from "mongodb";
import { approvedFilter, publicListingFilter, upcomingFilter } from "../listing-visibility";

/** The Listing as the capability check decoded it. */
type CheckedListing = { reviewRevision: number };
type SellerListing = CheckedListing & { userId: string };

/** Match the stored forms of an Upcoming Listing at the decoded Review revision. */
function upcomingRevision({ reviewRevision }: CheckedListing) {
  return {
    ...upcomingFilter(),
    // MongoDB matches both null and missing fields for the null operand.
    reviewRevision: reviewRevision === 0 ? { $in: [Long.ZERO, null] } : Long.fromNumber(reviewRevision),
  };
}

export const clearedSchedule = {
  scheduleId: null, startingSoonReminderAt: null, auctionStartsAt: null, auctionEndsAt: null,
  startingBid: null, bidIncrement: null,
};

export const listingPredicates = {
  /** The `correct` capability: the seller's Listing, still Upcoming at the checked revision. */
  correctable: (listing: SellerListing) => ({
    userId: new ObjectId(listing.userId),
    ...upcomingRevision(listing),
  }),
  /** The `review` capability: an Upcoming Listing at the checked revision. */
  reviewable: (listing: CheckedListing) => upcomingRevision(listing),
  /** The `start` capability: a correctable Listing that has Approval. */
  startable: (listing: SellerListing) => ({
    ...listingPredicates.correctable(listing),
    ...approvedFilter(),
  }),
  /** isPublicListing: the Listings buyers may see, comment on and watch. Guards writes and filters reads. */
  public: () => publicListingFilter.native(),
};
