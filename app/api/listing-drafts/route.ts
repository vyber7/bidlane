import getCurrentUser from "@/server/queries/getCurrentUser";
import { apiErrorResponse, errorResponse, parseApiInput, readJsonObject } from "@/server/platform/api-request";
import { createDraft } from "@/server/listing/listing-submission";
import { createDraftSchema } from "@/domain/schemas/listing-draft";
import { logger } from "@/server/platform/logger";
export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Please sign in to save a draft.", 401);
    const draft = await createDraft(user.id, parseApiInput(createDraftSchema, await readJsonObject(request)));
    return Response.json(draft, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = apiErrorResponse(error);
    if (response) return response;
    logger.warn("listing.draft_create_failed");
    return errorResponse("Your draft could not be saved. Please try again.", 503);
  }
}
