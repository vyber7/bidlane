import { ObjectId, type ClientSession, type Db } from "mongodb";
import { readSavedSearches } from "@/domain/schemas/saved-search";
import type { SavedSearch } from "@/domain/auction/saved-search";
import { readEmailPreference } from "@/domain/notifications/email-preferences";

export function savedSearchRepository(database: Db, session?: ClientSession) {
  const users = database.collection("User");
  return {
    async list(userId: string) {
      const user = await users.findOne({ _id: new ObjectId(userId) }, { session, projection: { savedSearches: 1 } });
      return readSavedSearches(user?.savedSearches);
    },
    // The command reads and replaces this bounded list in one transaction.
    async replace(userId: string, savedSearches: SavedSearch[]) {
      const result = await users.updateOne(
        { _id: new ObjectId(userId) },
        savedSearches.length
          ? { $set: { savedSearches, updatedAt: new Date() } }
          : { $unset: { savedSearches: "" }, $set: { updatedAt: new Date() } },
        { session },
      );
      if (!result.matchedCount) throw new Error("Account not found");
    },
    async *candidates(sellerId: string, isNoReserve: boolean) {
      const cursor = users.find({
        _id: { $ne: new ObjectId(sellerId) },
        savedSearches: { $exists: true },
        ...(!isNoReserve && { "savedSearches.noReserve": false }),
      }, { session, projection: { savedSearches: 1, savedSearchEmailsEnabled: 1 } });
      for await (const user of cursor) {
        yield {
          userId: user._id.toHexString(),
          searches: readSavedSearches(user.savedSearches),
          email: readEmailPreference("savedSearchEmailsEnabled", user.savedSearchEmailsEnabled),
        };
      }
    },
  };
}
