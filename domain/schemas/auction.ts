import { z } from "@/domain/schemas/zod";
import { listingIdSchema, requiredTextSchema, safeIntegerSchema, writeKeySchema } from "./common";

export const bidIdempotencyKeySchema = writeKeySchema({
  missing: "A valid Idempotency-Key header is required",
  malformed: "Idempotency-Key must contain 16–128 letters, digits, underscores, or hyphens",
});

export const bidRequestSchema = z.object({
  listingId: listingIdSchema,
  bidAmount: safeIntegerSchema("Bid amount"),
});

const explicitTime = z.union([z.iso.datetime({ offset: true }), z.number()]);
const auctionTime = (label: string) => z.unknown().transform((value, context) => {
  const parsed = explicitTime.safeParse(value);
  const time = parsed.success ? new Date(parsed.data) : null;
  if (time && Number.isFinite(time.getTime())) return time;
  context.addIssue({ code: "custom", message: `Choose ${label} time with a time zone.` });
  return z.NEVER;
});

/** A seller's request to open bidding. The closing time must name its time zone. */
export const auctionStartRequestSchema = z.object({
  listingId: listingIdSchema,
  startingBid: safeIntegerSchema("Starting bid", { allowZero: true }),
  bidIncrement: safeIntegerSchema("Bid increment"),
  endTime: auctionTime("an end"),
  startTime: auctionTime("a start").optional(),
  scheduleId: z.uuid().optional(),
});

export const cancelScheduleSchema = z.object({ listingId: listingIdSchema, scheduleId: z.uuid() });

/** A request that names only a Listing, such as asking for Finalization or recording a view. */
export const listingRequestSchema = z.object({
  listingId: listingIdSchema,
});

/** A user's request to add a Listing to, or remove it from, their Watchlist. */
export const watchlistRequestSchema = z.object({
  listingId: listingIdSchema,
  watching: z.boolean({ error: "Watchlist state must be a boolean" }),
});

export const MAX_COMMENT_LENGTH = 4000;

/** The Idempotency-Key a comment is retried with, validated like a bid's. */
export const commentIdempotencyKeySchema = writeKeySchema({
  missing: "A valid Idempotency-Key header is required to post a comment",
  malformed: "The comment's Idempotency-Key must contain 16–128 letters, digits, underscores, or hyphens",
});

export const commentRequestSchema = z.object({
  listingId: listingIdSchema,
  comment: requiredTextSchema("Comment is required").max(MAX_COMMENT_LENGTH, "Comments must be 4,000 characters or fewer"),
  // Preserve the existing API's treatment of non-string images as absent.
  image: z.preprocess((value) => typeof value === "string" ? value : undefined, z.string().max(2048).optional()),
});
