import { getNativeRepositories } from "@/server/platform/native-repositories";
import { runCommandTransaction } from "@/server/platform/command-transaction";
import type { AuctionListing } from "@/prisma/native/auctions";
import { logger } from "@/server/platform/logger";
import { listingChannel } from "@/server/realtime/catalog";
import { notificationsChanged, publish } from "@/server/realtime/server";
import { auctionResultNotifications } from "@/domain/notifications/notifications";
import { saveNotifications } from "@/server/notifications/notifications";
import { isDue, settle, type AuctionResult } from "@/domain/auction/auction-lifecycle";

export type { AuctionResult };

/**
 * Finalization's outcome. Success says whether this call ended the Auction or
 * found it already ended, so repeated requests are idempotent. A refusal names
 * its reason: the Listing does not exist, or its deadline has not passed.
 */
export type AuctionFinalization =
  | { ok: true; endedNow: true; result: AuctionResult; auctionEndsAt: Date }
  | { ok: true; endedNow: false; result: string | null }
  | { ok: false; reason: "not-found" }
  | { ok: false; reason: "not-due"; auctionEndsAt: Date | null };

export interface AuctionFinalizationBatch {
  checked: number;
  finalized: number;
  skipped: number;
  failed: number;
  hasMore: boolean;
}

async function notifyAuctionEnded(
  listingId: string,
  auctionEndsAt: Date,
  result: AuctionResult,
  userIds: string[]
) {
  await publish("auction.end_realtime_update_failed", [
    { channel: listingChannel(listingId), event: "auction-ended", payload: { auctionEndsAt: auctionEndsAt.toISOString(), result } },
    ...notificationsChanged(userIds),
  ], { listingId });
}

async function resolveCompetingFinalization(
  listingId: string,
  now: Date,
  retriesRemaining: number
): Promise<AuctionFinalization> {
  const current = await getNativeRepositories().auctions.find(listingId);

  if (!current) return { ok: false, reason: "not-found" };
  if (current.status !== "LIVE") {
    return { ok: true, endedNow: false, result: current.result };
  }

  if (!isDue(current, now)) {
    return { ok: false, reason: "not-due", auctionEndsAt: current.auctionEndsAt };
  }

  if (retriesRemaining > 0) {
    return finalizeCandidate(current, now, retriesRemaining - 1);
  }

  throw new Error(`Unable to claim expired auction ${listingId}`);
}

async function finalizeCandidate(
  listing: AuctionListing,
  now: Date,
  retriesRemaining = 1
): Promise<AuctionFinalization> {
  if (listing.status !== "LIVE") {
    return { ok: true, endedNow: false, result: listing.result };
  }
  if (!isDue(listing, now)) {
    return { ok: false, reason: "not-due", auctionEndsAt: listing.auctionEndsAt };
  }

  const result = settle(listing.currentBid, listing.reservePrice);

  // Match the price as well as the deadline so notifications describe the
  // winning bid even if an in-flight bid commits after the candidate was read.
  // Losing the claim, or contention, means a competing attempt got there first.
  const competing = () => resolveCompetingFinalization(listing.id, now, retriesRemaining);
  const outcome = await runCommandTransaction(async (tx) => {
    const claimed = await tx.auctions.finish(listing, result, now);
    if (claimed.count !== 1) return { ok: false, reason: "claim-lost" } as const;
    const notificationUsers = await saveNotifications(tx, auctionResultNotifications(listing, result, listing.auctionEndsAt));
    return { ok: true, notificationUsers } as const;
  }, {
    onContention: competing,
    afterCommit: ({ notificationUsers }) => notifyAuctionEnded(listing.id, listing.auctionEndsAt, result, notificationUsers),
  });
  if (!outcome.ok) return outcome.reason === "claim-lost" ? competing() : outcome;
  // Contention already answered with the competing attempt's outcome.
  if (!("notificationUsers" in outcome)) return outcome;
  return { ok: true, endedNow: true, result, auctionEndsAt: listing.auctionEndsAt };
}

export async function finalizeAuction(
  listingId: string,
  now = new Date()
): Promise<AuctionFinalization> {
  const listing = await getNativeRepositories().auctions.find(listingId);

  if (!listing) return { ok: false, reason: "not-found" };
  return finalizeCandidate(listing, now);
}

export async function finalizeExpiredAuctions(
  now = new Date(),
  batchSize = 100
): Promise<AuctionFinalizationBatch> {
  const safeBatchSize = Math.min(Math.max(Math.trunc(batchSize), 1), 100);
  const candidates = await getNativeRepositories().auctions.expired(now, safeBatchSize);

  const outcomes = await Promise.allSettled(
    candidates.map((listing) => finalizeCandidate(listing, now))
  );

  let finalized = 0;
  let skipped = 0;
  let failed = 0;

  outcomes.forEach((outcome, index) => {
    if (outcome.status === "rejected") {
      failed += 1;
      logger.error("auction.scheduled_finalization_failed", outcome.reason, {
        listingId: candidates[index]?.id,
      });
    } else if (outcome.value.ok && outcome.value.endedNow) {
      finalized += 1;
    } else {
      skipped += 1;
    }
  });

  return {
    checked: candidates.length,
    finalized,
    skipped,
    failed,
    hasMore: candidates.length === safeBatchSize,
  };
}
