import type { Listing } from "@/domain/types/database";

export const savedSearchLimit = 20;
export const searchLengthLimit = 100;

export type SavedSearch = { query: string; noReserve: boolean };

export function cleanQuery(query: string) {
  return query.trim().replace(/\s+/g, " ");
}

export function sameSearch(a: SavedSearch, b: SavedSearch) {
  return a.noReserve === b.noReserve && cleanQuery(a.query).toLowerCase() === cleanQuery(b.query).toLowerCase();
}

export function searchLabel({ query, noReserve }: SavedSearch) {
  if (!query) return "All no-reserve listings";
  return noReserve ? `${query} (no reserve)` : query;
}

type Searchable = Pick<Listing, "year" | "make" | "model" | "location" | "description">;

export function searchableText(listing: Searchable) {
  return cleanQuery([listing.year, listing.make, listing.model, listing.location, listing.description].join(" ")).toLowerCase();
}

export function matchesSearch(text: string, isNoReserve: boolean, search: SavedSearch) {
  return (!search.noReserve || isNoReserve) && text.includes(cleanQuery(search.query).toLowerCase());
}
