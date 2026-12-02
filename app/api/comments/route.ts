import getCurrentUser from "@/server/queries/getCurrentUser";
import { NextResponse } from "next/server";
import { logger } from "@/server/platform/logger";
import type { CommentResponse } from "@/domain/types/auction-events";
import { apiErrorResponse, readJsonObject, errorResponse, parseApiInput } from "@/server/platform/api-request";
import { commentRequestSchema } from "@/domain/schemas/auction";
import { postComment, type CommentRejection } from "@/server/engagement/engagement-commands";
import { assetRefusals } from "@/app/api/asset-refusals";
import { quotaUnavailable, tooManyRequests } from "@/app/api/quota-refusals";
import type { RefusalHttp } from "@/app/api/route-adapter";

// POST /api/comments
// Required fields in the body: comment, listingId
// Optional fields in the body: image
// Returns the public comment payload sent to real-time subscribers

const rejections = {
  "not-found": [404, "Listing not found"],
  "not-public": [409, "Comments open after the listing is approved."],
  busy: [503, "The listing is busy. Please try again."],
  unavailable: quotaUnavailable,
  ...assetRefusals,
} as const satisfies Record<CommentRejection | "unavailable", RefusalHttp>;

export async function POST(req: Request) {
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser?.id || !currentUser?.email)
      return errorResponse("Unauthorized", 401);

    const { listingId, comment, image } = parseApiInput(commentRequestSchema, await readJsonObject(req, 32768));
    const outcome = await postComment({ author: currentUser, listingId, body: comment, image });
    if (!outcome.ok) {
      const [status, message, headers] = outcome.reason === "rate-limited" ? tooManyRequests(outcome.retryAfter) : rejections[outcome.reason] as RefusalHttp;
      return Response.json({ error: message }, { status, headers });
    }
    return NextResponse.json({ comment: outcome.comment } satisfies CommentResponse, { status: 201 });
  } catch (error: unknown) {
    const response = apiErrorResponse(error);
    if (response) return response;
    logger.error("comment.create_failed", error);
    return errorResponse("Internal Server Error", 500);
  }
}
