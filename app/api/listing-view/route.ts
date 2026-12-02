import { listingRequestSchema } from "@/domain/schemas/auction";
import { recordView } from "@/server/engagement/engagement-commands";
import getCurrentUser from "@/server/queries/getCurrentUser";
import { route } from "@/app/api/route-adapter";

export const POST = route({
  // Anonymous visitors may ask too; their views aren't counted.
  signIn: "none",
  body: { schema: listingRequestSchema },
  run: async ({ body: { listingId } }) => {
    const viewer = await getCurrentUser();
    return recordView({ viewer: viewer?.id ? viewer : null, listingId });
  },
  refusals: {
    "not-found": [404, "Listing not found"],
    busy: [503, "The listing is busy. Please try again."],
  },
  respond: ({ views }) => Response.json({ views }),
  failure: { event: "listing.view_failed", message: "Unable to record view" },
});
