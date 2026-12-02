import { createDraft, draftRefusalMessages } from "@/server/listing/listing-submission";
import { createDraftSchema } from "@/domain/schemas/listing-draft";
import { assetRefusals } from "@/app/api/asset-refusals";
import { route } from "@/app/api/route-adapter";

/** Saves a new Draft for the signed-in seller. */
export const POST = route({
  signIn: "user",
  body: { schema: createDraftSchema },
  run: ({ user, body }) => createDraft(user.id, body),
  refusals: {
    "not-found": [404, draftRefusalMessages["not-found"]],
    deleted: [409, draftRefusalMessages.deleted],
    stale: [409, draftRefusalMessages.stale],
    busy: [503, draftRefusalMessages.busy],
    ...assetRefusals,
  },
  respond: ({ draft }) => Response.json(draft, { status: 201, headers: { "Cache-Control": "no-store" } }),
  failure: {
    event: "listing.draft_create_failed",
    message: "Your draft could not be saved. Please try again.",
    context: ({ user }) => ({ userId: user?.id }),
  },
});
