import { draftRefusalMessages, submitDraft } from "@/server/listing/listing-submission";
import { submitDraftSchema } from "@/domain/schemas/listing-draft";
import { emailVerificationRequired, route } from "@/app/api/route-adapter";

/**
 * Submission: hands in the signed-in seller's saved Draft. Listing data sent
 * directly is rejected, so every Listing starts from the owner's saved snapshot.
 * Replaying a submitted Draft is answered without a new verification check.
 */
export const POST = route({
  signIn: "user",
  body: { schema: submitDraftSchema },
  run: ({ user, body }) => submitDraft(user, body.draftId, body.revision),
  // The editor offers a way back to Profile for incomplete registration alone.
  codes: ["registration-required"],
  refusals: {
    "registration-required": [403, "Complete seller registration in Account → Profile before submitting a listing."],
    restricted: [403, "Selling is restricted. See your profile for details."],
    "not-found": [404, draftRefusalMessages["not-found"]],
    stale: [409, draftRefusalMessages.stale],
    unverified: emailVerificationRequired,
    incomplete: ({ message }) => [400, message],
    busy: [503, "The listing changed while submitting. Retry with the same draft."],
  },
  // A replayed Submission can return a now-active Listing. The submission UI
  // needs only its ID, never other users' accumulated activity.
  respond: ({ listingId }) => Response.json({ id: listingId }, { status: 201 }),
  failure: {
    event: "listing.create_failed",
    message: "Your listing could not be submitted. Please try again.",
    private: true,
  },
});
