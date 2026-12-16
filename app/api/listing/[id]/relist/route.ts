import { route } from "@/app/api/route-adapter";
import { listingIdSchema } from "@/domain/schemas/common";
import { z } from "@/domain/schemas/zod";
import { relistVehicle } from "@/server/listing/relist-vehicle";

export const POST = route({
  signIn: "user",
  params: z.object({ id: listingIdSchema }),
  body: { schema: z.strictObject({}) },
  run: ({ user, params }) => relistVehicle(user.id, params.id),
  refusals: {
    "not-found": [404, "Unsold listing not found."],
    incompatible: [409, "This listing cannot be copied. Start a new draft from your account."],
    "uploads-unavailable": [503, "Uploads are temporarily unavailable. Please try again."],
    busy: [503, "Could not open your draft. Please try again."],
  },
  respond: ({ draftId, publishedListingId, mediaSkipped }) => Response.json(
    { draftId, publishedListingId, mediaSkipped }, { headers: { "Cache-Control": "private, no-store" } },
  ),
  failure: {
    event: "listing.relist_failed",
    message: "Could not open your draft. Please try again.",
    context: ({ params }) => ({ listingId: params?.id }),
  },
});
