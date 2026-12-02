import { z } from "@/domain/schemas/zod";
import { listingIdSchema } from "@/domain/schemas/common";
import getCurrentUser from "@/server/queries/getCurrentUser";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { canViewListing } from "@/domain/listing/listing-capabilities";
import { route } from "@/app/api/route-adapter";

const invalidFolder = "Invalid listing image folder";

export const GET = route({
  signIn: "none",
  query: z.object({
    folder: z.string({ error: invalidFolder }).regex(/^listing-[a-f\d]{24}$/i, invalidFolder)
      .transform((folder) => folder.slice("listing-".length)).pipe(listingIdSchema),
  }),
  run: async ({ query }) => {
    const listing = await getNativeRepositories().listingAuthoring.find(query.folder);
    // Visitors may view public Listings, so the user is optional.
    if (!listing || !canViewListing(listing, await getCurrentUser())) return { ok: false as const, reason: "not-found" as const };
    return { ok: true as const, images: listing.images.map((url) => ({ url })) };
  },
  refusals: { "not-found": [404, "Listing not found"] },
  respond: ({ images }) => Response.json({ images }),
  failure: {
    event: "cloudinary.images_route_failed",
    message: "Failed to fetch images",
    context: ({ query }) => ({ listingId: query?.folder }),
  },
});
