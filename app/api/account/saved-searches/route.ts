import { route } from "@/app/api/route-adapter";
import { savedSearchLimit } from "@/domain/auction/saved-search";
import { savedSearchRequest } from "@/domain/schemas/saved-search";
import { setSavedSearch } from "@/server/engagement/saved-searches";

export const PATCH = route({
  signIn: "user",
  body: { schema: savedSearchRequest, maxBytes: 4096 },
  run: ({ user, body }) => setSavedSearch(user.id, body.search, body.saved),
  refusals: {
    limit: [409, `You have ${savedSearchLimit} saved searches. Remove one to save another.`],
    busy: [503, "Your saved searches are busy. Please try again."],
  },
  respond: ({ searches }) => Response.json({ searches }),
  failure: { event: "saved_search.update_failed", message: "Couldn’t update saved searches. Please try again.", private: true },
});
