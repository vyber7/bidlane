// The Review module's rules for who can see a Listing, and its Review labels.
// Pure and free of server and database dependencies, so client code and the
// data layer can both use them. The same rule as a database filter lives in
// the data layer (prisma/listing-visibility), built from the status vocabulary
// below.

import type { Listing } from "@/domain/types/database";
import type { ReviewStatus } from "./listing-codec";

type ReviewableListing = Pick<Listing, "status" | "reviewStatus">;

// The visibility rule, written once. Once bidding has opened a Listing is
// public in every Review state; before that it is public only with Approval.
// Listings stored without a status read as Upcoming.

/** Statuses after bidding has opened: public in every Review state. */
export const openedStatuses: readonly (string | null)[] = ["LIVE", "ENDED"];
/** Statuses before bidding opens, including Listings stored without a status. */
export const upcomingStatuses: readonly (string | null)[] = ["UPCOMING", null];
/** The Review status an Upcoming Listing needs to be public. */
export const approvedStatus: ReviewStatus = "APPROVED";

/** Approval: the Review decision that makes an Upcoming Listing public and lets its seller start the Auction. */
export function isApproved(listing: { reviewStatus: ReviewStatus | null }) {
  return listing.reviewStatus === approvedStatus;
}

export function isPublicListing(listing: ReviewableListing) {
  return openedStatuses.includes(listing.status) ||
    (upcomingStatuses.includes(listing.status) && isApproved(listing));
}

export const reviewLabels = {
  PENDING: "Awaiting review",
  APPROVED: "Approved",
  CHANGES_REQUESTED: "Changes requested",
} as const satisfies Record<ReviewStatus, string>;

export type ReviewLabel = (typeof reviewLabels)[keyof typeof reviewLabels];

// Listings submitted before Review existed have no review status; they are Awaiting review.
export function reviewLabel(listing: { reviewStatus: ReviewStatus | null }): ReviewLabel {
  return reviewLabels[listing.reviewStatus ?? "PENDING"];
}
