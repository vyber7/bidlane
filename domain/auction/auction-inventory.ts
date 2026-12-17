import { cleanQuery, searchableText, type SavedSearch } from "./saved-search";
import type { PublicListing } from "@/domain/listing/listing-codec";
import { auctionGroup, auctionPhase, auctionPrice, type AuctionGroup } from "./auction-lifecycle";

export const inventoryTabs = ["LIVE", "NO_RESERVE", "UPCOMING", "ENDED"] as const;
export type InventoryTab = (typeof inventoryTabs)[number];
export const defaultInventoryTab: InventoryTab = "LIVE";

const pageSize = 24;
export const auctionSidebarLimit = 10;

export const auctionSortOptions = [
  { value: "newest", label: "Newest listings" },
  { value: "ending-soon", label: "Ending soon" },
  { value: "bid-low", label: "Bid: low to high" },
  { value: "bid-high", label: "Bid: high to low" },
  { value: "mileage-low", label: "Lowest mileage" },
] as const;

export type AuctionSort = (typeof auctionSortOptions)[number]["value"];

interface InventoryFilters {
  q: string;
  status: InventoryTab;
  sort: AuctionSort;
}

type InventoryLocation = InventoryFilters & { page: number };

export function readAuctionInventory(params: Pick<URLSearchParams, "get">): InventoryLocation {
  const status = params.get("status")?.toUpperCase();
  const sort = params.get("sort");
  const requestedPage = Number(params.get("page"));

  return {
    q: params.get("q") ?? "",
    status: inventoryTabs.find((tab) => tab === status) ?? defaultInventoryTab,
    sort: auctionSortOptions.find((option) => option.value === sort)?.value ?? "newest",
    page: Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1,
  };
}

export function updateInventoryParams(params: URLSearchParams, updates: Partial<InventoryFilters> | { page: number }) {
  const next = new URLSearchParams(params);
  if ("page" in updates) {
    if (updates.page === 1) next.delete("page");
    else next.set("page", String(updates.page));
    return next;
  }

  if (updates.status !== undefined) next.set("status", updates.status.toLowerCase());
  if (updates.sort === "newest") next.delete("sort");
  else if (updates.sort !== undefined) next.set("sort", updates.sort);
  if (updates.q === "") next.delete("q");
  else if (updates.q !== undefined) next.set("q", updates.q);
  if (next.toString() !== params.toString()) next.delete("page");
  return next;
}

export function inventoryHref(status: InventoryTab) {
  const params = updateInventoryParams(new URLSearchParams(), { status });
  return `/?${params}#auctions`;
}

// A new match first appears under Coming Soon. Sort and pagination are transient.
export function savedSearchHref({ query, noReserve }: SavedSearch) {
  const params = updateInventoryParams(new URLSearchParams(), {
    q: query, status: noReserve ? "NO_RESERVE" : "UPCOMING",
  });
  return `/?${params}#auctions`;
}

const groupTabs = { live: "LIVE", upcoming: "UPCOMING", results: "ENDED" } as const satisfies
  Record<AuctionGroup, InventoryTab>;

/** Whether a Listing shows under a tab. Needs no clock: the tabs file by Auction group or Reserve. */
function matchesTab(listing: PublicListing, status: InventoryTab) {
  return status === "NO_RESERVE" ? listing.isNoReserve : groupTabs[auctionGroup(listing)] === status;
}

export function countInventoryTabs(listings: readonly PublicListing[]) {
  const count = (tab: InventoryTab) => listings.filter((listing) => matchesTab(listing, tab)).length;
  return {
    LIVE: count("LIVE"),
    NO_RESERVE: count("NO_RESERVE"),
    UPCOMING: count("UPCOMING"),
    ENDED: count("ENDED"),
  } satisfies Record<InventoryTab, number>;
}

/** Featured priority after Auctions accepting bids, by Auction group. */
const featuredGroupRank = { live: 1, upcoming: 2, results: 3 } as const satisfies Record<AuctionGroup, number>;

/** Featured priority: accepting bids, then other Live (Closing or blocked), then Upcoming, then Results. */
function featuredRank(listing: PublicListing, now: number) {
  const phase = auctionPhase(listing, now);
  if (phase.phase === "open" && phase.bidding.accepting) return 0;
  return featuredGroupRank[auctionGroup(listing)];
}

/** Keep the automatic first pick, then rotate through the other featured Listings in priority order. */
export function homeSpotlight(listings: PublicListing[], now: number) {
  // Keep real photography in the main feature; the page can promote an
  // upcoming car without photos separately in its coming-next row.
  const photographed = listings.filter((listing) => listing.coverImage || listing.images[0]);
  const ranked = (photographed.length ? photographed : [...listings]).sort((a, b) =>
    featuredRank(a, now) - featuredRank(b, now) ||
    Number(b.isFeatured) - Number(a.isFeatured) ||
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
    a.id.localeCompare(b.id)
  );
  const rotation = ranked.filter((listing, index) => index === 0 || listing.isFeatured);
  const featuredIds = new Set(rotation.map((listing) => listing.id));
  const comingNext = listings.find((listing) => matchesTab(listing, "UPCOMING") && !featuredIds.has(listing.id));
  const counts = countInventoryTabs(listings);

  return {
    featured: rotation[0] ?? null,
    rotation,
    comingNext: comingNext ?? null,
    counts,
    browse: (["LIVE", "UPCOMING", "ENDED"] as const).find((tab) => counts[tab] > 0) ?? null,
  };
}

export function inventoryPage(results: PublicListing[], requestedPage: number) {
  const pageCount = Math.ceil(results.length / pageSize);
  const page = Math.min(requestedPage, pageCount || 1);
  const start = (page - 1) * pageSize;
  return {
    listings: results.slice(start, start + pageSize),
    page,
    pageCount,
    previousPage: page > 1 ? page - 1 : null,
    nextPage: page < pageCount ? page + 1 : null,
  };
}

function compareOptionalNumbers(a: number | null, b: number | null, descending = false) {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return descending ? b - a : a - b;
}

/** Open Auctions by deadline first, then Closing ones, then everything else. The only key that reads the clock. */
function endingSoonKey(listing: PublicListing, now: number): [number, number] {
  const { phase } = auctionPhase(listing, now);
  if (phase === "open" && listing.auctionEndsAt) return [0, new Date(listing.auctionEndsAt).getTime()];
  return [phase === "closing" ? 1 : 2, 0];
}

/** The Listings under a tab that match a search, in their given order. Needs no clock. */
export function filterAuctions(listings: readonly PublicListing[], filters: Pick<InventoryFilters, "q" | "status">) {
  const query = cleanQuery(filters.q).toLowerCase();
  return listings.filter((listing) => {
    if (!matchesTab(listing, filters.status)) return false;
    return !query || searchableText(listing).includes(query);
  });
}

/**
 * Listings in a sort order, as a new array. Only "ending soon" reads `now`,
 * because the order of Open Auctions by deadline depends on the clock.
 */
export function sortAuctions<T extends PublicListing>(listings: readonly T[], sort: AuctionSort, now: number): T[] {
  return [...listings].sort((a, b) => {
    let order = 0;
    switch (sort) {
      case "ending-soon": {
        const [groupA, deadlineA] = endingSoonKey(a, now);
        const [groupB, deadlineB] = endingSoonKey(b, now);
        order = groupA - groupB || deadlineA - deadlineB;
        break;
      }
      case "bid-low":
      case "bid-high":
        order = compareOptionalNumbers(auctionPrice(a).amount, auctionPrice(b).amount, sort === "bid-high");
        break;
      case "mileage-low":
        order = a.miles - b.miles;
        break;
    }
    return order || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || a.id.localeCompare(b.id);
  });
}
