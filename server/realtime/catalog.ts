import type {
  AuctionEndedEvent,
  AuctionEndTimeEvent,
  AuctionStartedEvent,
  BidEvent,
  CommentEvent,
  WatcherCountEvent,
  WatchlistUpdateEvent,
} from "@/domain/types/auction-events";

/**
 * Every real-time update Bidlane sends, by channel kind. The keys are the wire
 * event names: browsers running an earlier deploy still listen for them, so
 * they never change.
 */
export interface RealtimeCatalog {
  /** A Listing's public channel. Anyone viewing the Listing subscribes. */
  listing: {
    "new-bid": BidEvent;
    /** The deadline moved under the Extension rule. */
    "new-end-time": AuctionEndTimeEvent;
    "auction-schedule-changed": Record<string, never>;
    "auction-started": AuctionStartedEvent;
    /** Finalization recorded the Result. */
    "auction-ended": AuctionEndedEvent;
    "new-comment": CommentEvent;
    "watcher-count-update": WatcherCountEvent;
  };
  /** A user's private channel. Only that user is authorized to subscribe. */
  user: {
    "notifications-changed": Record<string, never>;
    /**
     * A change to the user's Watchlist, from any tab or device. Its wire name
     * predates the single Watchlist update and stays for earlier deploys.
     */
    "watching-update": WatchlistUpdateEvent;
  };
}

export type ChannelKind = keyof RealtimeCatalog;
export type RealtimeEventName<K extends ChannelKind> = keyof RealtimeCatalog[K] & string;
export type RealtimePayload<K extends ChannelKind, E extends RealtimeEventName<K>> = RealtimeCatalog[K][E];

export interface RealtimeChannel<K extends ChannelKind = ChannelKind> {
  kind: K;
  key: string;
  /** The transport's channel name. */
  name: string;
}

export function listingChannel(listingId: string): RealtimeChannel<"listing"> {
  return { kind: "listing", key: listingId, name: `listing-${listingId}` };
}

export function userChannel(userId: string): RealtimeChannel<"user"> {
  return { kind: "user", key: userId, name: `private-user-${userId}` };
}

/** One real-time update: an event from the catalog, on a channel that carries it. */
export type RealtimeEvent = {
  [K in ChannelKind]: {
    [E in RealtimeEventName<K>]: { channel: RealtimeChannel<K>; event: E; payload: RealtimePayload<K, E> };
  }[RealtimeEventName<K>];
}[ChannelKind];
