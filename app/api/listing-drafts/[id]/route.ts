import { z } from "@/domain/schemas/zod";
import getCurrentUser from "@/server/queries/getCurrentUser";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { apiErrorResponse, errorResponse, parseApiInput, readJsonObject } from "@/server/platform/api-request";
import { deleteDraft, serializeDraft, updateDraft } from "@/server/listing/listing-submission";
import { draftRevisionSchema, updateDraftSchema } from "@/domain/schemas/listing-draft";
import { listingIdSchema } from "@/domain/schemas/common";
import { logger } from "@/server/platform/logger";
type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, { params }: Context) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Please sign in.", 401);
    const id = parseApiInput(listingIdSchema, (await params).id);
    const draft = await getNativeRepositories().drafts.owned(id, user.id);
    if (!draft) return errorResponse("Draft not found.", 404);
    return Response.json(serializeDraft(draft), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}
export async function PATCH(request: Request, { params }: Context) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Please sign in.", 401);
    const id = parseApiInput(listingIdSchema, (await params).id);
    const draft = await updateDraft(user.id, id, parseApiInput(updateDraftSchema, await readJsonObject(request)));
    return Response.json(draft, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}
export async function DELETE(request: Request, { params }: Context) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Please sign in.", 401);
    const id = parseApiInput(listingIdSchema, (await params).id);
    const { revision } = parseApiInput(z.object({ revision: draftRevisionSchema }), await readJsonObject(request));
    await deleteDraft(user.id, id, revision);
    return Response.json({ deleted: true });
  } catch (error) { return failure(error); }
}
function failure(error: unknown) {
  const response = apiErrorResponse(error);
  if (response) return response;
  logger.warn("listing.draft_request_failed");
  return errorResponse("Could not update your draft. Please try again.", 503);
}
