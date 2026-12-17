import { sameSearch, savedSearchLimit, type SavedSearch } from "@/domain/auction/saved-search";
import { runCommandTransaction } from "@/server/platform/command-transaction";

export function setSavedSearch(userId: string, search: SavedSearch, saved: boolean) {
  return runCommandTransaction(async ({ savedSearches }) => {
    const current = await savedSearches.list(userId);
    const matches = (entry: SavedSearch) => sameSearch(entry, search);
    if (current.some(matches) === saved) return { ok: true, searches: current } as const;
    if (saved && current.length >= savedSearchLimit) return { ok: false, reason: "limit" } as const;
    const searches = saved ? [search, ...current] : current.filter(entry => !matches(entry));
    await savedSearches.replace(userId, searches);
    return { ok: true, searches } as const;
  });
}
