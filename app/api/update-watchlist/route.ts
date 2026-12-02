import type { WatchlistResponse } from "@/domain/types/auction-events";
import { watchlistRequestSchema } from "@/domain/schemas/auction";
import { setWatch } from "@/server/engagement/engagement-commands";
import { route } from "@/app/api/route-adapter";

export const POST = route({
  signIn: "user",
  body: { schema: watchlistRequestSchema },
  run: ({ user, body: { listingId, watching } }) => setWatch({ watcher: user, listingId, watching }),
  refusals: {
    "not-found": [404, "Listing not found"],
    busy: [503, "The listing is busy. Please try again."],
  },
  respond: ({ watching }, { body: { listingId } }) => Response.json({ listingId, watching } satisfies WatchlistResponse),
  failure: {
    event: "watchlist.update_failed",
    message: "Unable to update watchlist",
    context: ({ user }) => ({ userId: user?.id }),
  },
});
