import { auctionStartRequestSchema } from "@/domain/schemas/auction";
import { startAuction } from "@/server/auction/auction-commands";
import { route } from "@/app/api/route-adapter";

export const POST = route({
  signIn: "user",
  body: { schema: auctionStartRequestSchema },
  run: ({ user, body: { listingId, startingBid, bidIncrement, endTime } }) =>
    startAuction({ sellerId: user.id, listingId, startingBid, bidIncrement, endsAt: endTime }),
  refusals: {
    "ends-in-past": [400, "End time must be in the future"],
    "ladder-too-large": [400, "Starting bid plus increment is too large"],
    "not-found": [404, "Listing not found"],
    "not-seller": [403, "Only the seller can start this auction"],
    "not-upcoming": [409, "Only an upcoming auction can be started"],
    "not-approved": [409, "This listing must be approved by an admin before the auction can start."],
    "already-started": [409, "Auction has already been started"],
    busy: [503, "The auction is busy. Please try again."],
  },
  respond: ({ auctionStartsAt, auctionEndsAt }) =>
    Response.json({ message: "Auction started", auctionStartsAt, auctionEndsAt }, { status: 201 }),
  failure: { event: "auction.start_failed", message: "Failed to create auction" },
});
