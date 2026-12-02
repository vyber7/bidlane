import getCurrentUser from "@/server/queries/getCurrentUser";
import { apiErrorResponse, errorResponse, parseApiInput, readJsonObject, requireListingId } from "@/server/platform/api-request";
import { logger } from "@/server/platform/logger";
import { listingCorrectionSchema } from "@/domain/schemas/listing";
import { correctionRefusalMessages, correctListing, type CorrectionRefusal } from "@/server/listing/listing-correction";

const refusalStatuses = {
  "not-found": 404,
  "not-owner": 403,
  "not-correctable": 409,
  stale: 409,
} as const satisfies Record<CorrectionRefusal["reason"], number>;

/** Corrects the signed-in seller's Listing and returns it to Awaiting review. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let listingId: string | undefined;
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Please sign in.", 401);
    listingId = requireListingId((await params).id);
    const correction = parseApiInput(listingCorrectionSchema, await readJsonObject(request));
    const outcome = await correctListing({ listingId, sellerId: user.id }, correction);
    if (!outcome.ok) return errorResponse(correctionRefusalMessages[outcome.reason], refusalStatuses[outcome.reason]);
    const { reviewStatus, reviewRevision } = outcome;
    return Response.json({ saved: true, reviewStatus, reviewRevision });
  } catch (error) {
    const response = apiErrorResponse(error);
    if (response) return response;
    logger.error("listing.edit_failed", error, { listingId });
    return errorResponse("Could not save your listing. Please try again.", 500);
  }
}
