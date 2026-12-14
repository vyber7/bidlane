import { route } from "@/app/api/route-adapter";
import { listingIdSchema } from "@/domain/schemas/common";
import { z } from "@/domain/schemas/zod";
import { setListingFeatured } from "@/server/listing/listing-feature";

export const PATCH = route({
  signIn: "admin",
  params: z.object({ id: listingIdSchema }),
  body: { schema: z.strictObject({ isFeatured: z.boolean() }) },
  run: ({ params, body }) => setListingFeatured(params.id, body.isFeatured),
  refusals: { "not-found": [404, "This listing is no longer public. Reload the page."] },
  respond: ({ isFeatured }) => Response.json({ isFeatured }),
  failure: {
    event: "listing.feature_failed",
    message: "Could not save the featured setting. Please try again.",
    context: ({ params }) => ({ listingId: params?.id }),
  },
});
