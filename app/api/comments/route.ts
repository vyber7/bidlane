import type { CommentResponse } from "@/domain/types/auction-events";
import { commentRequestSchema } from "@/domain/schemas/auction";
import { postComment } from "@/server/engagement/engagement-commands";
import { assetRefusals } from "@/app/api/asset-refusals";
import { quotaUnavailable, tooManyRequests } from "@/app/api/quota-refusals";
import { route } from "@/app/api/route-adapter";

/** Posts a comment as the signed-in user and returns the public comment sent to real-time subscribers. */
export const POST = route({
  signIn: "user",
  body: { schema: commentRequestSchema, maxBytes: 32768 },
  run: ({ user, body }) => postComment({ author: user, listingId: body.listingId, body: body.comment, image: body.image }),
  refusals: {
    "not-found": [404, "Listing not found"],
    "not-public": [409, "Comments open after the listing is approved."],
    busy: [503, "The listing is busy. Please try again."],
    "rate-limited": ({ retryAfter }) => tooManyRequests(retryAfter),
    unavailable: quotaUnavailable,
    ...assetRefusals,
  },
  respond: ({ comment }) => Response.json({ comment } satisfies CommentResponse, { status: 201 }),
  failure: { event: "comment.create_failed", message: "Internal Server Error" },
});
