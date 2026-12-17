import { z } from "./zod";
import { cleanQuery, searchLengthLimit } from "@/domain/auction/saved-search";

const search = z.object({
  query: z.string().transform(cleanQuery).pipe(z.string().max(searchLengthLimit, `Use at most ${searchLengthLimit} characters.`)),
  noReserve: z.boolean(),
}).refine(({ query, noReserve }) => query.length > 0 || noReserve, "Enter a search or choose No Reserve.");

export const savedSearchRequest = z.object({ search, saved: z.boolean() });

/** A malformed entry in a legacy account must never block Approval. */
export function readSavedSearches(value: unknown) {
  return Array.isArray(value) ? value.flatMap((item) => {
    const parsed = search.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  }) : [];
}
