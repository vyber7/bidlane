"use client";

import { api, getApiErrorMessage } from "./api-client";
import { toast } from "react-hot-toast";
import type { PublicListing } from "@/domain/listing/listing-codec";
import { auctionPhase, auctionStatusOrder } from "@/domain/auction/auction-lifecycle";
import type { BidWithAuthor, CommentWithAuthor } from "@/domain/types";
import type { AcceptedBidResponse, BidEvent } from "@/domain/types/auction-events";
import { listingChannel } from "@/server/realtime/catalog";
import { listenRealtime, listenRealtimeReady } from "@/server/realtime/client";
import { logger } from "@/server/platform/logger";
import { subscribeClock } from "./auction-clock";

/** The fields of a Listing that its Auction changes while the page is open. */
export type AuctionState = Pick<PublicListing,
  "status" | "result" | "scheduleId" | "auctionStartsAt" | "auctionEndsAt" | "startingBid" | "bidIncrement" |
  "currentBid" | "highestBidderId" | "isReserveMet" | "watcherCount"
>;

export interface AuctionViewSnapshot {
  auction: AuctionState;
  bids: BidWithAuthor[];
  comments: CommentWithAuthor[];
  /** A Finalization request for the current deadline is in flight. */
  finalizing: boolean;
}

/** The Auction as a server snapshot describes it, before any newer data. */
export function initialSnapshot(auction: AuctionState, bids: BidWithAuthor[] = [], comments: CommentWithAuthor[] = []): AuctionViewSnapshot {
  return { auction: auctionState(auction), bids, comments, finalizing: false };
}

export interface AuctionViewConsumer {
  /** Refreshes the page's server data, to recover missed Real-time updates. */
  refresh: () => void;
  /** Whether this consumer shows bids and comments, so new comments matter to it. */
  showsActivity: boolean;
  /**
   * Whether this consumer asks for Finalization once the Auction is Closing.
   * A consumer that only files the Auction follows it without asking: the
   * cron finalizes it anyway, and asking only speeds up what a viewer sees.
   */
  requestsFinalization: boolean;
}

const auctionKeys = [
  "status", "result", "scheduleId", "auctionStartsAt", "auctionEndsAt", "startingBid", "bidIncrement",
  "currentBid", "highestBidderId", "isReserveMet", "watcherCount",
] as const satisfies readonly (keyof AuctionState)[];

function auctionState(listing: AuctionState): AuctionState {
  return Object.fromEntries(auctionKeys.map((key) => [key, listing[key]])) as unknown as AuctionState;
}

const sameValue = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : Object.is(a, b);
const sameAuction = (a: AuctionState, b: AuctionState) => auctionKeys.every((key) => sameValue(a[key], b[key]));

const statusRank = (status: string) => auctionStatusOrder.indexOf(status as (typeof auctionStatusOrder)[number]);
const time = (date: Date | string) => new Date(date).getTime();

/**
 * Merges newer data into the Auction. Bids, Extensions and lifecycle
 * transitions only move forward, so a refresh started before a Real-time
 * update cannot roll that newer update back.
 */
function mergeAuction(previous: AuctionState, incoming: AuctionState): AuctionState {
  const keepBid = previous.currentBid !== null &&
    (incoming.currentBid === null || previous.currentBid > incoming.currentBid);
  const keepStatus = statusRank(previous.status) > statusRank(incoming.status);
  // A seller can bring a scheduled deadline forward or cancel it. Only
  // deadlines after opening obey the monotonic Extension rule.
  const keepEnd = keepStatus || (previous.status !== "UPCOMING" && previous.auctionEndsAt !== null &&
    (incoming.auctionEndsAt === null || time(previous.auctionEndsAt) > time(incoming.auctionEndsAt)));

  return {
    ...auctionState(incoming),
    // Accepted bids can only increase, even if an older snapshot arrives later.
    isReserveMet: previous.isReserveMet || incoming.isReserveMet,
    ...(keepBid && { currentBid: previous.currentBid, highestBidderId: previous.highestBidderId }),
    ...(keepStatus && {
      status: previous.status,
      result: previous.result,
      scheduleId: previous.scheduleId,
      auctionStartsAt: previous.auctionStartsAt,
      startingBid: previous.startingBid,
      bidIncrement: previous.bidIncrement,
    }),
    ...(keepEnd && { auctionEndsAt: previous.auctionEndsAt }),
  };
}

/** Adds incoming activity by id, returning `previous` itself when nothing is new. */
export function mergeActivity<T extends { id: string }>(previous: T[], incoming: readonly T[]) {
  const byId = new Map(previous.map((item) => [item.id, item]));
  if (incoming.every((item) => byId.get(item.id) === item)) return previous;
  for (const item of incoming) byId.set(item.id, item);
  return Array.from(byId.values());
}

const REFRESH_BATCH_MS = 250;

// Subscription acknowledgements arrive in a burst when a page of cards mounts,
// so the whole page recovers missed updates with one route refresh.
let pendingRefresh: { timer: ReturnType<typeof setTimeout>; requesters: Set<AuctionView> } | null = null;

function scheduleRefresh(view: AuctionView, refresh: () => void) {
  if (pendingRefresh) {
    pendingRefresh.requesters.add(view);
    return;
  }
  pendingRefresh = {
    requesters: new Set([view]),
    timer: setTimeout(() => {
      pendingRefresh = null;
      refresh();
    }, REFRESH_BATCH_MS),
  };
}

function cancelRefresh(view: AuctionView) {
  if (!pendingRefresh?.requesters.delete(view) || pendingRefresh.requesters.size) return;
  clearTimeout(pendingRefresh.timer);
  pendingRefresh = null;
}

/**
 * One Listing's Auction as this page knows it: the latest data merged from
 * server snapshots, Real-time updates and bid responses. It holds the
 * Listing's one Real-time subscription and, while a consumer requests it,
 * asks for Finalization once per deadline while the Auction is Closing.
 * Every component showing the Listing reads the same view.
 */
export class AuctionView {
  private snapshot: AuctionViewSnapshot;
  private readonly consumers = new Map<() => void, AuctionViewConsumer>();
  private stopRealtime: (() => void) | null = null;
  private stopClock: (() => void) | null = null;
  /** Finalization requests in flight, by deadline. */
  private readonly finalizations = new Map<string, Promise<unknown>>();
  /** The deadline Finalization was last asked for automatically. */
  private requested: string | null = null;
  private opening: string | null = null;
  private retryStartAt = 0;
  /** A deadline whose automatic request failed; asked again only when another component mounts. */
  private failed: string | null = null;

  constructor(readonly listingId: string, auction: AuctionState) {
    this.snapshot = initialSnapshot(auction);
  }

  getSnapshot = () => this.snapshot;

  subscribe(listener: () => void, consumer: AuctionViewConsumer) {
    this.consumers.set(listener, consumer);
    if (views.get(this.listingId) !== this) views.set(this.listingId, this);
    this.stopRealtime ??= this.listen();
    this.followClock();
    // A newly mounted component may ask again for a deadline whose request failed.
    this.failed = null;
    this.checkTransitions();
    return () => {
      this.consumers.delete(listener);
      if (!this.consumers.size) this.release();
      else this.followClock();
    };
  }

  /** Merges a server snapshot of the Listing, and of its activity from components that show it. */
  receive(listing: AuctionState, activity?: { bids: readonly BidWithAuthor[]; comments: readonly CommentWithAuthor[] }) {
    this.update(
      mergeAuction(this.snapshot.auction, listing),
      activity && mergeActivity(this.snapshot.bids, activity.bids),
      activity && mergeActivity(this.snapshot.comments, activity.comments),
    );
  }

  /** Applies a bid this browser placed, before or without its Real-time update. */
  acceptBid = ({ bid, auctionEndsAt }: AcceptedBidResponse) => this.receiveBid(bid, auctionEndsAt);

  /** Applies a comment this browser posted. */
  acceptComment = (comment: CommentWithAuthor) => {
    if (comment.listingId !== this.listingId) return;
    this.update(this.snapshot.auction, undefined, mergeActivity(this.snapshot.comments, [comment]));
  };

  /** Asks for Finalization of the current deadline now, joining any request in flight. */
  retryFinalization = async () => {
    try {
      await this.requestFinalization(this.deadlineId());
    } catch (error) {
      logger.error("auction.finalize.client_failed", error, { listingId: this.listingId });
      toast.error(getApiErrorMessage(error, "The auction results could not be finalized. Please try again."));
    }
  };

  private listen() {
    const channel = listingChannel(this.listingId);
    const stops = [
      listenRealtime(channel, "watcher-count-update", (event) => {
        if (event.listingId === this.listingId) this.patch({ watcherCount: event.watcherCount });
      }),
      listenRealtime(channel, "new-bid", (bid) => {
        this.receiveBid(bid);
        this.refresh();
      }),
      listenRealtime(channel, "new-end-time", ({ newEndTime }) => this.patch({ auctionEndsAt: new Date(newEndTime) })),
      listenRealtime(channel, "auction-schedule-changed", () => this.refresh()),
      listenRealtime(channel, "auction-started", (event) => {
        this.patch({
          ...event,
          status: "LIVE",
          scheduleId: null,
          auctionStartsAt: new Date(event.auctionStartsAt),
          auctionEndsAt: new Date(event.auctionEndsAt),
        });
        this.refresh();
      }),
      listenRealtime(channel, "auction-ended", (event) => {
        this.patch({ status: "ENDED", result: event.result, auctionEndsAt: new Date(event.auctionEndsAt) });
        this.refresh();
      }),
      // Only components that show activity care about new comments.
      listenRealtime(channel, "new-comment", (comment) => {
        if (![...this.consumers.values()].some((consumer) => consumer.showsActivity)) return;
        this.acceptComment(comment);
        this.refresh();
      }),
      // Recover updates missed before subscribing or while disconnected.
      listenRealtimeReady(channel, () => this.refresh()),
    ];
    return () => stops.forEach((stop) => stop());
  }

  private patch(patch: Partial<AuctionState>) {
    const current = this.snapshot.auction;
    this.update(mergeAuction(current, { ...current, ...patch }));
  }

  private receiveBid(bid: BidEvent, auctionEndsAt?: string) {
    if (bid.listingId !== this.listingId) return;
    const current = this.snapshot.auction;
    this.update(
      mergeAuction(current, {
        ...current,
        currentBid: bid.amount,
        isReserveMet: bid.isReserveMet ?? current.isReserveMet,
        highestBidderId: bid.userId,
        ...(auctionEndsAt && { auctionEndsAt: new Date(auctionEndsAt) }),
      }),
      mergeActivity(this.snapshot.bids, [bid]),
    );
  }

  private update(auction: AuctionState, bids = this.snapshot.bids, comments = this.snapshot.comments) {
    const previous = this.snapshot;
    const nextAuction = sameAuction(previous.auction, auction) ? previous.auction : auction;
    if (nextAuction === previous.auction && bids === previous.bids && comments === previous.comments) return;
    this.snapshot = { ...previous, auction: nextAuction, bids, comments, finalizing: this.finalizations.has(this.deadlineId(nextAuction)) };
    this.followClock();
    this.checkTransitions();
    this.notify();
  }

  private notify() {
    const finalizing = this.finalizations.has(this.deadlineId());
    if (finalizing !== this.snapshot.finalizing) this.snapshot = { ...this.snapshot, finalizing };
    for (const listener of [...this.consumers.keys()]) listener();
  }

  private deadlineId(auction = this.snapshot.auction) {
    return auction.auctionEndsAt ? new Date(auction.auctionEndsAt).toISOString() : "";
  }

  /** Whether any consumer asks for Finalization. */
  private requestsFinalization() {
    return [...this.consumers.values()].some((consumer) => consumer.requestsFinalization);
  }

  /** Follow scheduled openings and deadlines for visible cards and detail views. */
  private followClock() {
    const { status, scheduleId, auctionStartsAt, auctionEndsAt } = this.snapshot.auction;
    const ticking = this.requestsFinalization() && (
      (status === "LIVE" && auctionEndsAt !== null) || (status === "UPCOMING" && scheduleId && auctionStartsAt)
    );
    if (ticking) this.stopClock ??= subscribeClock(() => this.checkTransitions());
    else {
      this.stopClock?.();
      this.stopClock = null;
    }
  }

  private checkTransitions() {
    if (!this.requestsFinalization()) return;
    const auction = this.snapshot.auction;
    const now = Date.now();
    if (auction.status === "UPCOMING" && auction.scheduleId && auction.auctionStartsAt && time(auction.auctionStartsAt) <= now) {
      // The server owns the clock. A fast client or a missed event may need a
      // later refresh. Share a single request across all instances of a card.
      if (this.opening === auction.scheduleId && now < this.retryStartAt) return;
      this.opening = auction.scheduleId;
      this.retryStartAt = Infinity;
      void api.post("/api/auction-open", { listingId: this.listingId })
        .catch(() => { /* An early request or another viewer winning the race is expected. */ })
        .finally(() => {
          if (this.opening === auction.scheduleId) this.retryStartAt = Date.now() + 15000;
          this.refresh();
        });
      return;
    }
    if (auctionPhase(auction, now).phase !== "closing") return;
    const deadline = this.deadlineId();
    if (this.requested === deadline || this.failed === deadline) return;
    this.requested = deadline;
    void this.requestFinalization(deadline).catch((error: unknown) => {
      if (this.requested === deadline) this.requested = null;
      this.failed = deadline;
      logger.warn("auction.auto_finalize_client_failed", { listingId: this.listingId, error: String(error) });
    });
  }

  private requestFinalization(deadline: string) {
    const pending = this.finalizations.get(deadline);
    if (pending) return pending;

    const request = api.post("/api/auction-finalize", { listingId: this.listingId }).finally(() => {
      this.finalizations.delete(deadline);
      this.notify();
      // Even an earlier deadline's refusal can reveal an Extension we missed.
      this.refresh();
    });
    this.finalizations.set(deadline, request);
    this.notify();
    return request;
  }

  private refresh() {
    const consumer = this.consumers.values().next().value;
    if (consumer) scheduleRefresh(this, consumer.refresh);
  }

  private release() {
    this.stopRealtime?.();
    this.stopRealtime = null;
    this.followClock();
    cancelRefresh(this);
    if (views.get(this.listingId) === this) views.delete(this.listingId);
  }
}

// The page's Auction views, one per Listing: this map is what lets every card,
// row and dashboard showing a Listing share one view. A view leaves when the
// last component showing its Listing unmounts.
const views = new Map<string, AuctionView>();

/** The page's Auction view of `listing`, created from it if no component shows it yet. */
export function auctionView(listing: AuctionState & { id: string }) {
  // A server render shares nothing between requests: each component gets its own view.
  if (typeof window === "undefined") return new AuctionView(listing.id, listing);
  let view = views.get(listing.id);
  if (!view) {
    view = new AuctionView(listing.id, listing);
    views.set(listing.id, view);
  }
  return view;
}
