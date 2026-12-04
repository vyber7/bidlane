"use client";

import { useSearchParams } from "next/navigation";
import { startTransition, useMemo, useOptimistic } from "react";
import {
  countInventoryTabs,
  filterAuctions,
  inventoryPage,
  readAuctionInventory,
  sortAuctions,
  updateInventoryParams,
  type AuctionSort,
  type InventoryTab,
} from "@/domain/auction/auction-inventory";
import type { PublicListing } from "@/domain/listing/listing-codec";
import { auctionGroup } from "@/domain/auction/auction-lifecycle";
import { useAuctionViews } from "./useAuction";

function navigateInventory(updates: Parameters<typeof updateInventoryParams>[1], mode: "push" | "replace" = "push") {
  // Read the current location so rapid interactions preserve each other's changes.
  const url = new URL(window.location.href);
  const params = updateInventoryParams(url.searchParams, updates);
  if (params.toString() === url.searchParams.toString()) return;

  url.search = params.toString();
  const href = `${url.pathname}${url.search}${url.hash}`;
  if (mode === "replace") window.history.replaceState(null, "", href);
  else window.history.pushState(null, "", href);
}

/**
 * The homepage inventory: tabs, counts, search, sorting and pagination over the
 * page's shared Auction views, so an Auction that starts or ends while the page
 * is open moves to its tab and the counts follow. Only "ending soon" reads
 * `now`, the moment the page was rendered.
 */
export default function useAuctionInventory(listings: PublicListing[], now: number) {
  const searchParams = useSearchParams();
  const { status, sort, page, q } = useMemo(() => readAuctionInventory(searchParams), [searchParams]);
  const [query, setOptimisticQuery] = useOptimistic(q);

  // Follow every Listing whose Auction group can still change (Upcoming and
  // Live), including those the tab or search hides, so one can move into view
  // as well as out of it. Results never move, so the subscriptions stay
  // bounded by the inventory that is not Results.
  const changing = useMemo(() => listings.filter((listing) => auctionGroup(listing) !== "results"), [listings]);
  const fileAuction = useAuctionViews(changing, { requestsFinalization: false });

  // Every Listing as the page now knows it, Results included, for filing,
  // counting and sorting.
  const latestListings = useMemo(() => listings.map((listing) => fileAuction(listing).listing), [listings, fileAuction]);
  const counts = useMemo(() => countInventoryTabs(latestListings), [latestListings]);
  const sorted = useMemo(
    () => sortAuctions(filterAuctions(latestListings, { status, q: query }), sort, now),
    [latestListings, status, query, sort, now],
  );

  // Hand each card its server Listing, not the latest one: a card hydrates
  // from server data and reads the shared view itself through useAuction.
  const serverListings = useMemo(() => new Map(listings.map((listing) => [listing.id, listing])), [listings]);
  const results = useMemo(
    () => sorted.map((latest) => serverListings.get(latest.id) ?? latest),
    [sorted, serverListings],
  );

  return {
    activeTab: status,
    counts,
    query,
    sort,
    resultCount: results.length,
    resultsPage: inventoryPage(results, page),
    setQuery: (q: string) => {
      startTransition(() => {
        setOptimisticQuery(q);
        navigateInventory({ q }, "replace");
      });
    },
    setStatus: (nextStatus: InventoryTab) => navigateInventory({ status: nextStatus }),
    setSort: (nextSort: AuctionSort) => navigateInventory({ sort: nextSort }),
    setPage: (nextPage: number) => navigateInventory({ page: nextPage }),
  };
}
