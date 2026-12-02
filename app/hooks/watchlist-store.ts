"use client";

import axios from "axios";
import toast from "react-hot-toast";
import type { PublicListing } from "@/domain/listing/listing-codec";
import type { WatchlistResponse, WatchlistUpdateEvent } from "@/domain/types/auction-events";
import { deserializeListing } from "@/domain/utils/listing-serialization";
import { getApiErrorMessage } from "@/server/platform/api-error";
import { userChannel } from "@/server/realtime/catalog";
import { listenRealtime } from "@/server/realtime/client";

/** How long a local Watchlist change outranks an older server snapshot and its echo is expected. */
export const WATCH_INTENT_MS = 30_000;
const failureMessage = "The Watchlist could not be updated. Please try again.";

/** The Real-time update the server sends for one of this page's own changes. */
interface Echo {
  watching: boolean;
  until: number;
}

interface Entry {
  /** What every view shows. */
  watching: boolean;
  /** The last state the server confirmed. A failed change reverts to it. */
  confirmed: boolean;
  /** The Listing snapshot the Watchlist dashboard shows. */
  listing?: PublicListing;
  /** Until when the user's latest choice on this page outranks server snapshots. */
  intentUntil: number;
  /** A request is in flight. Requests for one Listing run one at a time. */
  sending: boolean;
  /** The request whose response sets `confirmed`; none once a newer change superseded it. */
  request?: Echo;
  /**
   * Echoes of this page's requests still to arrive, oldest first. An update
   * that matches none of them is a change made in another tab or device.
   */
  echoes: Echo[];
  /** Callers waiting for the pending change to settle. */
  waiters: Array<(saved: boolean) => void>;
}

/**
 * One signed-in user's Watchlist in this browser, keyed by Listing. Every watch
 * toggle and the Watchlist dashboard read and write through it, so they agree.
 */
export class WatchlistStore {
  private readonly entries = new Map<string, Entry>();
  /** The Watchlist dashboard's order. A Listing removed here keeps its place so undo restores it there. */
  private order: string[] = [];
  private seeded = false;
  private snapshot: PublicListing[] | null = null;
  private readonly listeners = new Set<() => void>();
  private stopListening: (() => void) | null = null;

  constructor(readonly userId: string, private readonly onIdle: (store: WatchlistStore) => void) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    this.stopListening ??= listenRealtime(userChannel(this.userId), "watching-update", (update) => this.apply(update));
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        this.stopListening?.();
        this.stopListening = null;
      }
      this.releaseIfIdle();
    };
  };

  /** Whether the user watches the Listing, or undefined before anything told the store. */
  isWatching(listingId: string) {
    return this.entries.get(listingId)?.watching;
  }

  /** The watched Listings in Watchlist order, or null until the dashboard has seeded them. */
  watchlist(): PublicListing[] | null {
    if (!this.seeded) return null;
    this.snapshot ??= this.order.flatMap((id) => {
      const entry = this.entries.get(id);
      return entry?.watching && entry.listing ? [entry.listing] : [];
    });
    return this.snapshot;
  }

  /** Adopts a server snapshot of one Listing's watch state, unless a local change is pending. */
  seed(listingId: string, watching: boolean) {
    const entry = this.entry(listingId);
    if (this.isPending(entry) || entry.watching === watching) return;
    entry.watching = entry.confirmed = watching;
    this.changed();
  }

  /** Adopts the server's Watchlist, keeping Listings the user just watched on this page. */
  seedWatchlist(listings: readonly PublicListing[]) {
    const ids = new Set(listings.map((listing) => listing.id));
    const kept = this.order.filter((id) => {
      const entry = this.entries.get(id)!;
      return !ids.has(id) && entry.watching && this.isPending(entry);
    });
    for (const listing of listings) {
      const entry = this.entry(listing.id);
      entry.listing = listing;
      if (!this.isPending(entry)) entry.watching = entry.confirmed = true;
    }
    this.order = [...kept, ...ids];
    this.seeded = true;
    this.changed();
  }

  /**
   * Records the user's choice and saves it. Rapid changes coalesce, so the
   * server settles on the last choice. Resolves false when saving failed, after
   * every view has reverted and the user has been told.
   */
  set(listing: PublicListing, watching: boolean): Promise<boolean> {
    const entry = this.entry(listing.id);
    entry.listing ??= listing;
    entry.watching = watching;
    entry.intentUntil = Date.now() + WATCH_INTENT_MS;
    if (watching && !this.order.includes(listing.id)) this.order.unshift(listing.id);
    this.changed();
    const settled = new Promise<boolean>((resolve) => entry.waiters.push(resolve));
    if (!entry.sending) void this.save(listing.id, entry);
    return settled;
  }

  private async save(listingId: string, entry: Entry) {
    entry.sending = true;
    try {
      // Each response may find a newer choice; send until the server has the latest.
      while (entry.watching !== entry.confirmed || entry.waiters.length) {
        const waiters = entry.waiters.splice(0);
        const desired = entry.watching;
        const echo: Echo = { watching: desired, until: Date.now() + WATCH_INTENT_MS };
        entry.request = echo;
        entry.echoes.push(echo);
        try {
          const response = await axios.post<WatchlistResponse>("/api/update-watchlist", { listingId, watching: desired });
          if (entry.request === echo) {
            entry.confirmed = response.data.watching;
            if (entry.watching === desired) {
              entry.watching = entry.confirmed;
              entry.intentUntil = Date.now() + WATCH_INTENT_MS;
            }
          }
        } catch (error) {
          entry.echoes = entry.echoes.filter((expected) => expected !== echo);
          entry.intentUntil = 0;
          entry.watching = entry.confirmed;
          for (const resolve of [...waiters, ...entry.waiters.splice(0)]) resolve(false);
          toast.error(getApiErrorMessage(error, failureMessage));
          return;
        }
        for (const resolve of waiters) resolve(true);
      }
    } finally {
      entry.sending = false;
      entry.request = undefined;
      this.changed();
      this.releaseIfIdle();
    }
  }

  /** Applies a Watchlist change from any tab or device. */
  private apply({ listing: payload, watching }: WatchlistUpdateEvent) {
    const listing = deserializeListing(payload);
    const entry = this.entry(listing.id);
    const own = this.receiveEcho(entry, watching);
    if (own) {
      // Show nothing new while a later own change is in flight or still to echo.
      if (!entry.sending && !entry.echoes.length) entry.watching = entry.confirmed = watching;
    } else this.applyElsewhere(entry, watching);

    const listed = this.order.includes(listing.id);
    if (watching && entry.watching && !listed) {
      entry.listing = listing;
      this.order.unshift(listing.id);
    } else if (!own && !watching && !entry.watching && listed) {
      // Removed elsewhere: it has no place to be restored to here.
      this.order = this.order.filter((id) => id !== listing.id);
    }
    this.changed();
  }

  /** Whether the update is the echo of one of this page's own changes, which it then stops expecting. */
  private receiveEcho(entry: Entry, watching: boolean) {
    const now = Date.now();
    entry.echoes = entry.echoes.filter(({ until }) => until > now);
    const index = entry.echoes.findIndex((echo) => echo.watching === watching);
    if (index < 0) return false;
    // Echoes arrive in order, so any before this one were missed.
    entry.echoes = entry.echoes.slice(index + 1);
    return true;
  }

  /** Applies a change made in another tab or device, unless a newer choice on this page is being saved. */
  private applyElsewhere(entry: Entry, watching: boolean) {
    entry.confirmed = watching;
    if (entry.request && !entry.echoes.includes(entry.request)) {
      // Our request committed first, so its response is already out of date.
      const superseded = entry.watching === entry.request.watching;
      entry.request = undefined;
      if (!superseded) return;
    } else if (entry.sending) return;
    entry.watching = watching;
    entry.intentUntil = 0;
  }

  private entry(listingId: string) {
    let entry = this.entries.get(listingId);
    if (!entry) {
      entry = { watching: false, confirmed: false, intentUntil: 0, sending: false, echoes: [], waiters: [] };
      this.entries.set(listingId, entry);
    }
    return entry;
  }

  private isPending(entry: Entry) {
    return entry.sending || entry.intentUntil > Date.now();
  }

  private changed() {
    this.snapshot = null;
    for (const listener of [...this.listeners]) listener();
  }

  private releaseIfIdle() {
    if (this.listeners.size || [...this.entries.values()].some((entry) => entry.sending)) return;
    this.onIdle(this);
  }
}

const stores = new Map<string, WatchlistStore>();

/** The signed-in user's Watchlist store, shared by every component on the page. */
export function watchlistStore(userId: string) {
  let store = stores.get(userId);
  if (!store) {
    store = new WatchlistStore(userId, (idle) => {
      if (stores.get(userId) === idle) stores.delete(userId);
    });
    stores.set(userId, store);
  }
  return store;
}
