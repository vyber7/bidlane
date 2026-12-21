import type { NativeRepositories } from "@/prisma/native/repositories";
import { dueOpening, openAuction, publishOpening, publishScheduleChange, type OpeningTerms } from "./auction-opening";
import { runCommandTransaction } from "@/server/platform/command-transaction";
import { runKeyedWrite } from "@/server/platform/keyed-write";
import { listingChannel } from "@/server/realtime/catalog";
import { notificationsChanged, publish } from "@/server/realtime/server";
import { checkAbuseLimit, type AbuseLimitRejection } from "@/server/quotas/abuse-limits";
import {
  scheduleNotification,
  outbidNotifications,
} from "@/domain/notifications/notifications";
import { saveNotifications } from "@/server/notifications/notifications";
import { auctionPhase, extendedDeadline, isReserveMet } from "@/domain/auction/auction-lifecycle";
import { listingCapabilities } from "@/domain/listing/listing-capabilities";
import { MAX_INTEGER } from "@/domain/schemas/common";
import type { AcceptedBidResponse } from "@/domain/types/auction-events";

// Auction commands: each one owns its transaction, retries, idempotency and
// the events it publishes after commit, and returns a typed outcome. Routes
// only parse requests and map rejections to HTTP. Finalization lives in
// auction-finalization.ts and follows the same shape.
//
// Every command reports transaction contention as the "busy" rejection.
// The bid quota's refusals are reported as the bid's own.

// ---------------------------------------------------------------------------
// Place a bid

export interface BidRequest {
  bidder: { id: string; emailVerified?: Date | null };
  listingId: string;
  amount: number;
  /** The client's Idempotency-Key, scoped to the bidder. */
  key: string;
}

export type BidRejection =
  | { reason: "key-reused" }
  | { reason: "unverified" }
  | { reason: "registration-required" }
  | { reason: "restricted" }
  | { reason: "not-found" }
  | { reason: "own-listing" }
  | { reason: "not-open" }
  | { reason: "unconfigured" }
  | { reason: "limit-reached" }
  | { reason: "below-minimum"; minimumBid: number }
  /** Another bid or Extension committed between reading and claiming the auction. */
  | { reason: "outpaced" }
  | { reason: "busy" }
  | AbuseLimitRejection;

export type BidOutcome =
  | { ok: true; replayed: boolean; response: AcceptedBidResponse }
  | ({ ok: false } & BidRejection);

type AcceptedBid = {
  response: AcceptedBidResponse;
  extended: boolean;
  notificationUsers: string[];
  opening?: OpeningTerms;
};

export async function placeBid(request: BidRequest, now: () => Date = () => new Date()): Promise<BidOutcome> {
  const { bidder, listingId, amount, key } = request;
  const outcome = await runKeyedWrite<{ listingId: string; amount: number; response: AcceptedBidResponse }, { response: AcceptedBidResponse }, AcceptedBid, BidRejection>({
    findPrevious: (tx) => tx.bidSubmissions.find(bidder.id, key),
    // Accepted replays acknowledge history without placing another bid.
    compare: (previous) => previous.listingId !== listingId || previous.amount !== amount
      ? { ok: false, reason: "key-reused" }
      : { ok: true, response: previous.response },
    // Keep quota writes outside the bid transaction so rejected bids count.
    admit: async () => {
      if (!bidder.emailVerified) return { reason: "unverified" } as const;
      const quota = await checkAbuseLimit("bid", bidder.id);
      return quota.ok ? null : quota;
    },
    // The driver retries transient conflicts within a bounded native session.
    write: (tx) => writeBid(tx, request, now()),
    // Publishing is best effort after commit.
    afterCommit: (accepted) => publishAcceptedBid(listingId, accepted),
  });
  if (!outcome.ok) return outcome;
  return { ok: true, replayed: outcome.replayed, response: outcome.response };
}

async function writeBid(
  tx: NativeRepositories,
  { bidder, listingId, amount, key }: BidRequest,
  bidTime: Date,
): Promise<({ ok: true } & AcceptedBid) | ({ ok: false } & BidRejection)> {
  const listing = await tx.auctions.find(listingId);
  if (!listing) return { ok: false, reason: "not-found" };
  if (listing.userId === bidder.id) return { ok: false, reason: "own-listing" };

  // A bid can reach the server before either opening request. Validate it
  // against the scheduled terms first, then commit both transitions together.
  if (!await tx.sanctions.allowed(bidder.id, "bidding")) return { ok: false, reason: "restricted" };
  if (process.env.BIDDER_REGISTRATION_MODE !== "preview" && !await tx.marketplaceRegistrations.allowBid(bidder.id)) {
    return { ok: false, reason: "registration-required" };
  }
  const due = dueOpening(listing, bidTime);
  const phase = auctionPhase(due ? { ...listing, status: "LIVE" } : listing, bidTime.getTime());
  if (phase.phase !== "open") return { ok: false, reason: "not-open" };
  if (!phase.bidding.accepting) {
    const { reason } = phase.bidding;
    return { ok: false, reason: reason === "unconfigured" || reason === "limit-reached" ? reason : "not-open" };
  }

  const { minimumBid, endsAt } = phase.bidding;
  if (amount < minimumBid) return { ok: false, reason: "below-minimum", minimumBid };

  const { extended, endsAt: auctionEndsAt } = extendedDeadline(endsAt, bidTime);
  const opening = due && await openAuction(tx, listing, due.terms, bidTime);
  if (opening && !opening.ok) return { ok: false, reason: "outpaced" };

  // Optimistic locking on the previous price and end time prevents two
  // concurrent requests from both becoming the accepted highest bid.
  const claimed = await tx.auctions.claimBid(listing, { amount, userId: bidder.id, auctionEndsAt }, bidTime);
  if (claimed.count !== 1) return { ok: false, reason: "outpaced" };

  const bid = await tx.auctions.createBid({ amount, createdAt: bidTime, listingId, userId: bidder.id });
  const notificationUsers = await saveNotifications(tx, outbidNotifications(listing, bid));
  const response = {
    bid: { ...bid, createdAt: bid.createdAt.toISOString(), isReserveMet: isReserveMet(bid.amount, listing.reservePrice) },
    currentBid: bid.amount,
    auctionEndsAt: auctionEndsAt.toISOString(),
  } satisfies AcceptedBidResponse;
  await tx.bidSubmissions.create({ userId: bidder.id, key, listingId, amount, response }, bidTime);
  return {
    ok: true, response, extended, opening: due?.terms,
    notificationUsers: [...(opening?.notificationUsers ?? []), ...notificationUsers],
  };
}

async function publishAcceptedBid(
  listingId: string,
  { response, extended, notificationUsers, opening }: AcceptedBid,
) {
  if (opening) await publishOpening(listingId, opening, []);
  const channel = listingChannel(listingId);
  await publish("bid.realtime_update_failed", [
    { channel, event: "new-bid", payload: response.bid },
    ...(extended ? [{ channel, event: "new-end-time", payload: { newEndTime: response.auctionEndsAt } } as const] : []),
    ...notificationsChanged(notificationUsers),
  ], { listingId });
}

// ---------------------------------------------------------------------------
// Manage an Upcoming auction

export async function cancelSchedule(sellerId: string, listingId: string, scheduleId: string) {
  return runCommandTransaction(async tx => {
    const listing = await tx.auctions.find(listingId);
    if (!listing) return { ok: false, reason: "not-found" } as const;
    const now = new Date();
    const { start } = listingCapabilities(listing, { id: sellerId }, now.getTime());
    if (!start.allowed) return { ok: false, reason: start.reason } as const;
    if (listing.scheduleId !== scheduleId || !await tx.auctions.clearSchedule(listing, now))
      return { ok: false, reason: "schedule-changed" } as const;
    const notice = scheduleNotification(listing, scheduleId, "cancelled", now);
    return { ok: true, users: await saveNotifications(tx, [notice]) } as const;
  }, { afterCommit: ({ users }) => publishScheduleChange(listingId, users) });
}

export interface StartRequest {
  sellerId: string;
  listingId: string;
  startingBid: number;
  bidIncrement: number;
  endsAt: Date;
  startsAt?: Date;
  /** The schedule the seller saw, absent when creating the first one. */
  scheduleId?: string;
}

export type StartRejection =
  | "invalid-start"
  | "restricted"
  | "schedule-changed"
  | "ends-in-past"
  | "ladder-too-large"
  | "not-found"
  | "not-seller"
  | "not-upcoming"
  | "not-approved"
  /** A competing start, or an approval change, committed first. */
  | "already-started"
  | "busy";

export type StartOutcome =
  | { ok: true; auctionStartsAt: Date; auctionEndsAt: Date; scheduleId?: string }
  | { ok: false; reason: StartRejection };

export async function startAuction(request: StartRequest, now = new Date()): Promise<StartOutcome> {
  const { sellerId, listingId, startingBid, bidIncrement, endsAt, startsAt } = request;
  // The first bid after the starting bid must still be a storable amount.
  if (startingBid + bidIncrement > MAX_INTEGER) return { ok: false, reason: "ladder-too-large" };
  if (!(endsAt > now)) return { ok: false, reason: "ends-in-past" };

  if (startsAt && !(startsAt > now && startsAt < endsAt)) return { ok: false, reason: "invalid-start" };
  const scheduleId = startsAt ? crypto.randomUUID() : undefined;
  const terms = { auctionStartsAt: startsAt ?? now, auctionEndsAt: endsAt, startingBid, bidIncrement };
  const started = await runCommandTransaction(async (tx) => {
    const listing = await tx.auctions.find(listingId);
    if (!listing) return { ok: false, reason: "not-found" } as const;
    const { start } = listingCapabilities(listing, { id: sellerId }, now.getTime());
    if (!start.allowed) return { ok: false, reason: start.reason } as const;

    if (!await tx.sanctions.allowed(sellerId, "selling")) return { ok: false, reason: "restricted" } as const;
    if (listing.scheduleId !== (request.scheduleId ?? null)) return { ok: false, reason: "schedule-changed" } as const;
    if (startsAt && scheduleId) {
      // Saving unchanged terms must not reset the reminder or notify watchers twice.
      if (listing.scheduleId && listing.auctionStartsAt?.getTime() === startsAt.getTime() &&
          listing.auctionEndsAt?.getTime() === endsAt.getTime() &&
          listing.startingBid === startingBid && listing.bidIncrement === bidIncrement) {
        return { ok: true, unchanged: listing.scheduleId } as const;
      }
      const saved = await tx.auctions.schedule(listing, scheduleId, terms, now);
      if (!saved) return { ok: false, reason: "schedule-changed" } as const;
      const notification = scheduleNotification(listing, scheduleId, listing.scheduleId ? "rescheduled" : "scheduled", now);
      return { ok: true, notificationUsers: await saveNotifications(tx, [notification]) } as const;
    }
    return openAuction(tx, listing, terms, now);
  }, {
    afterCommit: result => {
      if ("unchanged" in result) return;
      return scheduleId
        ? publishScheduleChange(listingId, result.notificationUsers)
        : publishOpening(listingId, terms, result.notificationUsers);
    },
  });
  if (!started.ok) return started;

  const savedId = "unchanged" in started ? started.unchanged : scheduleId;
  return { ok: true, auctionStartsAt: terms.auctionStartsAt, auctionEndsAt: endsAt, ...(savedId && { scheduleId: savedId }) };
}
