// The public-Listing rule as database filters. The rule itself (which statuses
// are public, and when Approval is required) is defined once in the Review
// rules; these filters must agree with isPublicListing, which the Listing
// visibility integration test checks against a real database.

import { MongoAndExpr, MongoOrExpr, MongoFieldFilter as field } from "@prisma/orm-mongo/query-ast";
import { approvedStatus, openedStatuses, upcomingStatuses } from "@/domain/listing/listing-review-rules";

// Mutable copies for the query builders, which take plain arrays.
const opened = [...openedStatuses];
const upcoming = [...upcomingStatuses];

/** An Upcoming Listing as a database filter, including Listings stored without a status. */
export function upcomingFilter() {
  return { status: { $in: upcoming } };
}

/** The Approval requirement as a database filter, for guarded writes. */
export function approvedFilter() {
  return { reviewStatus: approvedStatus };
}

/** isPublicListing as a database filter: `native` for driver queries, `read` for ORM reads. */
export const publicListingFilter = {
  native: () => ({
    $or: [
      { status: { $in: opened } },
      { ...upcomingFilter(), ...approvedFilter() },
    ],
  }),
  read: () => MongoOrExpr.of([
    field.in("status", opened),
    MongoAndExpr.of([field.in("status", upcoming), field.eq("reviewStatus", approvedStatus)]),
  ]),
};
