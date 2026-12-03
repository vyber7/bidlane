import { z } from "@/domain/schemas/zod";
import { listingIdSchema } from "@/domain/schemas/common";
import { listingCorrectionSchema } from "@/domain/schemas/listing";
import { correctionRefusalMessages, correctListing } from "@/server/listing/listing-correction";
import { assetRefusals } from "@/app/api/asset-refusals";
import { route } from "@/app/api/route-adapter";

const refusal = (status: number, reason: keyof typeof correctionRefusalMessages) => [status, correctionRefusalMessages[reason]] as const;

/** Corrects the signed-in seller's Listing and returns it to Awaiting review. */
export const PATCH = route({
  signIn: "user",
  params: z.object({ id: listingIdSchema }),
  body: { schema: listingCorrectionSchema },
  run: ({ user, params, body }) => correctListing({ listingId: params.id, sellerId: user.id }, body),
  refusals: {
    "not-found": refusal(404, "not-found"),
    "not-seller": refusal(403, "not-seller"),
    "not-correctable": refusal(409, "not-correctable"),
    stale: refusal(409, "stale"),
    "key-reused": refusal(409, "key-reused"),
    ...assetRefusals,
  },
  respond: ({ reviewStatus, reviewRevision }) => Response.json({ saved: true, reviewStatus, reviewRevision }),
  failure: {
    event: "listing.edit_failed",
    message: "Could not save your listing. Please try again.",
    context: ({ params }) => ({ listingId: params?.id }),
  },
});
