import { auctionStartRequestSchema, cancelScheduleSchema } from "@/domain/schemas/auction";
import { cancelSchedule, startAuction } from "@/server/auction/auction-commands";
import { route } from "@/app/api/route-adapter";

export const POST = route({
  signIn: "user",
  body: { schema: auctionStartRequestSchema },
  run: ({ user, body: { listingId, startingBid, bidIncrement, endTime, startTime, scheduleId } }) =>
    startAuction({ sellerId: user.id, listingId, startingBid, bidIncrement, endsAt: endTime, startsAt: startTime, scheduleId }),
  refusals: {
    restricted: [403, "Selling is restricted. See your profile for details."],
    "invalid-start": [400, "Choose a future start time before the end time."],
    "schedule-changed": [409, "This schedule changed. Reload the listing before trying again."],
    "ends-in-past": [400, "End time must be in the future"],
    "ladder-too-large": [400, "Starting bid plus increment is too large"],
    "not-found": [404, "Listing not found"],
    "not-seller": [403, "Only the seller can start this auction"],
    "not-upcoming": [409, "Only an upcoming auction can be started"],
    "not-approved": [409, "This listing must be approved by an admin before the auction can start."],
    "already-started": [409, "Auction has already been started"],
    busy: [503, "The auction is busy. Please try again."],
  },
  respond: ({ auctionStartsAt, auctionEndsAt, scheduleId }) =>
    Response.json({ message: scheduleId ? "Auction scheduled" : "Auction started", scheduleId, auctionStartsAt, auctionEndsAt }, { status: 201 }),
  failure: { event: "auction.start_failed", message: "Failed to create auction" },
});

export const DELETE = route({
  signIn: "user",
  body: { schema: cancelScheduleSchema },
  run: ({ user, body }) => cancelSchedule(user.id, body.listingId, body.scheduleId),
  refusals: {
    "not-found": [404, "Listing not found"],
    "not-seller": [403, "Only the seller can cancel this schedule."],
    "not-upcoming": [409, "Bidding has already opened."],
    "not-approved": [409, "This listing is no longer approved."],
    "schedule-changed": [409, "This schedule changed. Reload the listing before trying again."],
    busy: [503, "The auction is busy. Please try again."],
  },
  respond: () => Response.json({ message: "Schedule cancelled" }),
  failure: { event: "auction.cancel_schedule_failed", message: "Failed to cancel the schedule" },
});
