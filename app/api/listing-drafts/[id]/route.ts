import { z } from "@/domain/schemas/zod";
import { deleteDraft, draftRefusalMessages, getDraft, updateDraft } from "@/server/listing/listing-submission";
import { draftRevisionSchema, updateDraftSchema } from "@/domain/schemas/listing-draft";
import { listingIdSchema } from "@/domain/schemas/common";
import { assetRefusals } from "@/app/api/asset-refusals";
import { route } from "@/app/api/route-adapter";

const params = z.object({ id: listingIdSchema });
const notFound = [404, draftRefusalMessages["not-found"]] as const;
const stale = [409, draftRefusalMessages.stale] as const;
const failure = {
  event: "listing.draft_request_failed",
  message: "Could not update your draft. Please try again.",
  context: ({ user, params }: { user?: { id: string }; params?: { id: string } }) => ({ userId: user?.id, draftId: params?.id }),
};
const noStore = { "Cache-Control": "no-store" };

/** Reads the signed-in seller's Draft. */
export const GET = route({
  signIn: "user",
  params,
  run: ({ user, params }) => getDraft(user.id, params.id),
  refusals: { "not-found": notFound },
  respond: ({ draft }) => Response.json(draft, { headers: noStore }),
  failure,
});

/** Saves the seller's changes at the revision they loaded. */
export const PATCH = route({
  signIn: "user",
  params,
  body: { schema: updateDraftSchema },
  run: ({ user, params, body }) => updateDraft(user.id, params.id, body),
  refusals: {
    "not-found": notFound,
    submitted: [409, draftRefusalMessages.submitted],
    stale,
    ...assetRefusals,
  },
  respond: ({ draft }) => Response.json(draft, { headers: noStore }),
  failure,
});

/** Deletes the seller's unsubmitted Draft at the revision they loaded. */
export const DELETE = route({
  signIn: "user",
  params,
  body: { schema: z.object({ revision: draftRevisionSchema }) },
  run: ({ user, params, body }) => deleteDraft(user.id, params.id, body.revision),
  refusals: { "not-found": notFound, stale },
  respond: () => Response.json({ deleted: true }),
  failure,
});
