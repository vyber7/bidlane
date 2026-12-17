import { z } from "@/domain/schemas/zod";
import { listingIdSchema } from "@/domain/schemas/common";
import { listingDecisionSchema } from "@/domain/schemas/listing-review";
import { reviewListing } from "@/server/listing/listing-review";
import { administratorRequired, route } from "@/app/api/route-adapter";

/** Records an administrator's Review decision at the revision they loaded. */
export const POST = route({
  signIn: "admin",
  params: z.object({ id: listingIdSchema }),
  body: { schema: listingDecisionSchema },
  run: ({ user, params, body }) => reviewListing(user, params.id, body),
  refusals: {
    "not-found": [404, "Listing not found."],
    "not-admin": administratorRequired,
    "own-listing": [403, "Another administrator must review your listing."],
    "not-upcoming": [409, "Only upcoming listings can be reviewed."],
    stale: [409, "This listing changed. Reload and review the latest version."],
  },
  respond: ({ reviewStatus, reviewRevision }) =>
    Response.json({ reviewStatus, reviewRevision }, { headers: { "Cache-Control": "private, no-store" } }),
  failure: {
    event: "listing.review_failed",
    message: "Could not save this review. Please try again.",
    context: ({ params }) => ({ listingId: params?.id }),
  },
});
