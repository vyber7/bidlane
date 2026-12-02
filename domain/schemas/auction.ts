import { z } from "@/domain/schemas/zod";
import { listingIdSchema, requiredTextSchema, safeIntegerSchema } from "./common";

export const bidIdempotencyKeySchema = z.string({ error: "A valid Idempotency-Key header is required" })
  .regex(/^[a-zA-Z0-9_-]{16,128}$/, "Idempotency-Key must contain 16–128 letters, digits, underscores, or hyphens");

export const bidRequestSchema = z.object({
  listingId: listingIdSchema,
  bidAmount: safeIntegerSchema("Bid amount"),
});

const explicitEndTime = z.union([z.iso.datetime({ offset: true }), z.number()]);

/** A seller's request to open bidding. The closing time must name its time zone. */
export const auctionStartRequestSchema = z.object({
  listingId: listingIdSchema,
  startingBid: safeIntegerSchema("Starting bid", { allowZero: true }),
  bidIncrement: safeIntegerSchema("Bid increment"),
  endTime: z.unknown().transform((value, context) => {
    const parsed = explicitEndTime.safeParse(value);
    const endsAt = parsed.success ? new Date(parsed.data) : null;
    if (endsAt && !Number.isNaN(endsAt.getTime())) return endsAt;
    context.addIssue({ code: "custom", message: "Choose an end time with a time zone." });
    return z.NEVER;
  }),
});

/** A request that names only a Listing, such as asking for Finalization or recording a view. */
export const listingRequestSchema = z.object({
  listingId: listingIdSchema,
});

/** A user's request to add a Listing to, or remove it from, their Watchlist. */
export const watchlistRequestSchema = z.object({
  listingId: listingIdSchema,
  watching: z.boolean({ error: "Watchlist state must be a boolean" }),
});

/**
 * Whether a failed bid request was definitely rejected or might have committed.
 * The bid command is idempotent per Idempotency-Key, so an uncertain outcome is
 * resolved by retrying the same bid with the same key; a rejected bid is not
 * committed and the bidder may change the amount and try again.
 */
export type FailedBidOutcome = "rejected" | "uncertain";

/**
 * Classifies a failed bid request by its HTTP status (undefined when no
 * response arrived). Only a 4xx other than 408 (timeout) and 429 (rate limited)
 * proves the bid was not placed; anything else may follow a committed bid.
 */
export function classifyFailedBidRequest(status: number | undefined): FailedBidOutcome {
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429 ? "rejected" : "uncertain";
}

export const MAX_COMMENT_LENGTH = 4000;

export const commentRequestSchema = z.object({
  listingId: listingIdSchema,
  comment: requiredTextSchema("Comment is required").max(MAX_COMMENT_LENGTH, "Comments must be 4,000 characters or fewer"),
  // Preserve the existing API's treatment of non-string images as absent.
  image: z.preprocess((value) => typeof value === "string" ? value : undefined, z.string().max(2048).optional()),
});
