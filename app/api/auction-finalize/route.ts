import { listingRequestSchema } from "@/domain/schemas/auction";
import { finalizeAuction } from "@/server/auction/auction-finalization";
import { route } from "@/app/api/route-adapter";

export const POST = route({
  signIn: "none",
  body: { schema: listingRequestSchema },
  run: ({ body }) => finalizeAuction(body.listingId),
  refusals: {
    "not-found": [404, "Listing not found"],
    "not-due": [409, "Auction cannot end before its scheduled time"],
  },
  respond: (finalization) => Response.json(finalization),
  failure: { event: "auction.finalize_failed", message: "Error finalizing auction" },
});
