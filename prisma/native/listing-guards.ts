import { Long } from "mongodb";
import { upcomingFilter } from "../listing-visibility";

/** Match the stored forms of an Upcoming Listing at the decoded Review revision. */
export function upcomingRevisionFilter(revision: number) {
  return {
    ...upcomingFilter(),
    // MongoDB matches both null and missing fields for the null operand.
    reviewRevision: revision === 0 ? { $in: [Long.ZERO, null] } : Long.fromNumber(revision),
  };
}
