import { z } from "@/domain/schemas/zod";
import { bidIdempotencyKeySchema, bidRequestSchema } from "@/domain/schemas/auction";
import { placeBid } from "@/server/auction/auction-commands";
import { emailVerificationRequired, route } from "@/app/api/route-adapter";
import { quotaUnavailable, tooManyRequests } from "@/app/api/quota-refusals";

export const POST = route({
  signIn: "user",
  body: { schema: bidRequestSchema, maxBytes: 4096 },
  headers: z.object({ "idempotency-key": bidIdempotencyKeySchema }),
  run: ({ user, body, headers }) =>
    placeBid({ bidder: user, listingId: body.listingId, amount: body.bidAmount, key: headers["idempotency-key"] }),
  refusals: {
    "key-reused": [409, "Idempotency-Key was already used for a different bid"],
    unverified: emailVerificationRequired,
    "registration-required": [403, "Complete bidder registration in Account → Profile before bidding."],
    restricted: [403, "Bidding is restricted. See your profile for details."],
    "not-found": [404, "Listing not found"],
    "own-listing": [403, "Sellers cannot bid on their listing"],
    "not-open": [409, "Auction is not open for bidding"],
    unconfigured: [409, "Auction bidding is not configured"],
    "limit-reached": [409, "Auction cannot accept a higher bid"],
    "below-minimum": ({ minimumBid }) => [400, `Bid must be at least ${minimumBid}`],
    outpaced: [409, "The auction changed while placing this bid; please try again"],
    busy: [503, "Bidding is busy; retry this same request"],
    "rate-limited": ({ retryAfter }) => tooManyRequests(retryAfter),
    unavailable: quotaUnavailable,
  },
  respond: ({ response }) => Response.json(response, { status: 201 }),
  failure: { event: "bid.place_failed", message: "Internal Server Error" },
});
