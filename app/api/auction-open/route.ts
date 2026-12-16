import { listingRequestSchema } from "@/domain/schemas/auction";
import { openScheduledAuction } from "@/server/auction/auction-schedule";
import { route } from "@/app/api/route-adapter";

// A viewer can wake a due Auction, but never choose its time or terms.
export const POST = route({
  signIn: "none",
  body: { schema: listingRequestSchema },
  run: ({ body }) => openScheduledAuction(body.listingId),
  refusals: {
    "not-due": [409, "No auction is due to open."],
    "already-started": [409, "Auction has already been started"],
    busy: [503, "The auction is busy. Please try again."],
  },
  respond: ({ terms }) => Response.json({ opened: Boolean(terms) }),
  failure: { event: "auction.open_failed", message: "Could not open the auction" },
});
