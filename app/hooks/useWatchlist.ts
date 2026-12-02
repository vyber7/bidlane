"use client";

import { useCallback, useLayoutEffect, useSyncExternalStore } from "react";
import toast from "react-hot-toast";
import type { PublicListing } from "@/domain/listing/listing-codec";
import { watchlistStore, type WatchlistStore } from "./watchlist-store";

const noSubscription = () => () => {};

/** The signed-in user's Watchlist store, or null while signed out. */
export function useWatchlistStore(userId?: string | null): WatchlistStore | null {
  return userId ? watchlistStore(userId) : null;
}

/**
 * Whether the viewer watches `listing`, and a toggle. Every toggle and the
 * Watchlist dashboard on the page share one Watchlist store, so they agree.
 */
export default function useWatchlist({ listing, userId }: {
  listing: PublicListing;
  userId?: string | null;
}) {
  const store = useWatchlistStore(userId);
  const listingId = listing.id;
  const initialWatching = listing.isWatching;

  useLayoutEffect(() => {
    store?.seed(listingId, initialWatching);
  }, [store, listingId, initialWatching]);

  const watching = useSyncExternalStore(
    store?.subscribe ?? noSubscription,
    () => store?.isWatching(listingId) ?? initialWatching,
    () => initialWatching,
  );

  const toggle = useCallback(() => {
    if (!store) {
      toast.error("You need to be logged in!");
      return;
    }
    void store.set(listing, !(store.isWatching(listing.id) ?? listing.isWatching));
  }, [store, listing]);

  return { watching, toggle };
}
