"use client";

import type { PublicListing } from "@/domain/listing/listing-codec";
import { auctionGroup, auctionPhase, type AuctionGroup, type AuctionPhase } from "@/domain/auction/auction-lifecycle";
import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import type { BidWithAuthor, CommentWithAuthor } from "@/domain/types";
import useCountDown from "./useCountDown";
import { describeAuction } from "@/domain/auction/auction-display";
import { auctionView, initialSnapshot, mergeActivity, type AuctionViewSnapshot } from "./auction-view-store";

const emptyBids: BidWithAuthor[] = [];
const emptyComments: CommentWithAuthor[] = [];

export interface AuctionViewOptions {
  /** Who is looking: null or absent for an anonymous visitor. */
  viewerId?: string | null;
  /** Pass bids and comments only from views that show activity. */
  bids?: BidWithAuthor[];
  comments?: CommentWithAuthor[];
}

/**
 * The Auction view for one viewer: the page's shared view of the Listing (its
 * Real-time updates, newer data and Finalization), with the phase, countdown
 * and display for this viewer. Every component showing the same Listing on a
 * page shares one view, so they agree and the Listing has one Real-time
 * subscription and one Finalization request.
 */
export default function useAuction<T extends PublicListing>(
  listing: T,
  { viewerId = null, bids = emptyBids, comments = emptyComments }: AuctionViewOptions = {},
) {
  const { refresh } = useRouter();
  const view = auctionView(listing);
  const showsActivity = bids !== emptyBids || comments !== emptyComments;

  const subscribe = useCallback(
    (onChange: () => void) => view.subscribe(onChange, { refresh, showsActivity, requestsFinalization: true }),
    [view, refresh, showsActivity],
  );
  // Hydration must render what the server did, even if the shared view has
  // already moved on, so both use this component's own server data.
  const serverSnapshot = useMemo(() => initialSnapshot(listing, bids, comments), [listing, bids, comments]);
  const snapshot = useSyncExternalStore(subscribe, view.getSnapshot, () => serverSnapshot);

  useLayoutEffect(() => {
    view.receive(listing, showsActivity ? { bids, comments } : undefined);
  }, [view, listing, bids, comments, showsActivity]);

  // The view receives this component's activity only after its first render,
  // so every render includes it.
  const currentBids = useMemo(() => showsActivity ? mergeActivity(bids, snapshot.bids) : emptyBids, [showsActivity, bids, snapshot.bids]);
  const currentComments = useMemo(() => showsActivity ? mergeActivity(comments, snapshot.comments) : emptyComments, [showsActivity, comments, snapshot.comments]);

  // Keep this component's own Listing fields (such as the viewer's Watchlist
  // state) and take the Auction from the shared view.
  const currentListing = useMemo(() => ({ ...listing, ...snapshot.auction }), [listing, snapshot.auction]);
  const opening = currentListing.status === "UPCOMING" && currentListing.scheduleId && currentListing.auctionStartsAt;
  const { currentTime, ticking, ...countdown } = useCountDown(
    currentListing.status === "LIVE" ? currentListing.auctionEndsAt : opening || null,
  );
  // A ticking countdown means the phase depends on the clock; until the first
  // reading arrives the auction is syncing (null). Otherwise time is irrelevant.
  const phase: AuctionPhase | null = !opening && ticking && currentTime === null
    ? null
    : auctionPhase(currentListing, currentTime ?? 0);

  return {
    listing: currentListing,
    bids: currentBids,
    comments: currentComments,
    ...countdown,
    openingLabel: opening ? (countdown.expired ? "Opening…" : countdown.timeLeft ? `Opens in ${countdown.timeLeft}` : "Opens soon") : null,
    phase,
    viewerId,
    display: describeAuction(currentListing, phase, viewerId),
    finalization: { finalizing: snapshot.finalizing, retry: view.retryFinalization },
    acceptBid: view.acceptBid,
    acceptComment: view.acceptComment,
  };
}

export interface FiledAuction<T extends PublicListing> {
  /** The Listing with its shared Auction view applied. */
  listing: T;
  group: AuctionGroup;
}

/**
 * The page's shared Auction views of a list of Listings, for a dashboard that
 * files each Listing by its Auction group. It follows every Listing in the
 * list, including those a filter hides, so a Listing can move into view as
 * well as out of it. The rows read the same views.
 *
 * Pass `requestsFinalization: false` to follow the Listings without asking
 * for Finalization, when cards that show them ask for it themselves.
 */
export function useAuctionViews<T extends PublicListing>(
  listings: readonly T[],
  { requestsFinalization = true }: { requestsFinalization?: boolean } = {},
) {
  const { refresh } = useRouter();
  const ids = listings.map((listing) => listing.id).join("\n");
  // The views change only when the Listings in the list do, not on every new array.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const views = useMemo(() => listings.map(auctionView), [ids]);

  const subscribe = useCallback((onChange: () => void) => {
    const stops = views.map((view) => view.subscribe(onChange, { refresh, showsActivity: false, requestsFinalization }));
    return () => stops.forEach((stop) => stop());
  }, [views, refresh, requestsFinalization]);
  const cache = useRef<AuctionViewSnapshot[]>([]);
  const getSnapshot = useCallback(() => {
    const next = views.map((view) => view.getSnapshot());
    const previous = cache.current;
    if (next.length !== previous.length || next.some((snapshot, index) => snapshot !== previous[index])) cache.current = next;
    return cache.current;
  }, [views]);
  const snapshots = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useLayoutEffect(() => {
    listings.forEach((listing) => auctionView(listing).receive(listing));
  }, [listings]);

  // Changes only when a view does, so callers can memoise what they derive from it.
  return useMemo(() => {
    const byId = new Map(views.map((view, index) => [view.listingId, snapshots[index]?.auction]));
    /** A Listing with its shared Auction view applied, if it is in `listings`, and the group it is filed under. */
    return (listing: T): FiledAuction<T> => {
      const auction = byId.get(listing.id);
      const current = auction ? { ...listing, ...auction } : listing;
      return { listing: current, group: auctionGroup(current) };
    };
  }, [views, snapshots]);
}
