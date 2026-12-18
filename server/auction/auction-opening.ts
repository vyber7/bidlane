import type { AuctionListing } from "@/prisma/native/auctions";
import type { NativeRepositories } from "@/prisma/native/repositories";
import { auctionLiveNotifications, scheduleNotification } from "@/domain/notifications/notifications";
import { saveNotifications } from "@/server/notifications/notifications";
import { listingChannel } from "@/server/realtime/catalog";
import { notificationsChanged, publish } from "@/server/realtime/server";

export type OpeningTerms = {
  auctionStartsAt: Date;
  auctionEndsAt: Date;
  startingBid: number;
  bidIncrement: number;
};

/** Only an explicit, approved schedule can authorize opening without the seller. */
export function dueOpening(listing: AuctionListing, now: Date) {
  const { status, reviewStatus, scheduleId, auctionStartsAt, auctionEndsAt, startingBid, bidIncrement } = listing;
  if (
    status !== "UPCOMING" ||
    reviewStatus !== "APPROVED" ||
    !scheduleId ||
    !auctionStartsAt ||
    auctionStartsAt > now
  )
    return null;
  if (!auctionEndsAt || startingBid === null || bidIncrement === null)
    throw new Error("Incomplete auction schedule");
  return { scheduleId, terms: { auctionStartsAt, auctionEndsAt, startingBid, bidIncrement } };
}

// Manual starts, the scheduled job and viewers reaching zero all claim the
// same Upcoming listing and commit its Notifications in the same transaction.
export async function openAuction(
  tx: NativeRepositories,
  listing: AuctionListing,
  terms: OpeningTerms,
  now: Date,
) {
  if (listing.scheduleId && !await tx.sanctions.allowed(listing.userId, "selling")) return { ok: false, reason: "already-started" } as const;
  const updated = await tx.auctions.start(listing, terms, now);
  if (updated.count !== 1) return { ok: false, reason: "already-started" } as const;
  const notices = auctionLiveNotifications(listing, now);
  if (listing.scheduleId) notices.push(scheduleNotification(listing, listing.scheduleId, "opened", now));
  return { ok: true, notificationUsers: await saveNotifications(tx, notices) } as const;
}

export function publishOpening(listingId: string, terms: OpeningTerms, users: string[]) {
  const { auctionStartsAt, auctionEndsAt, startingBid, bidIncrement } = terms;
  return publish(
    "auction.start_realtime_update_failed",
    [
      {
        channel: listingChannel(listingId),
        event: "auction-started",
        payload: {
          auctionStartsAt: auctionStartsAt.toISOString(),
          auctionEndsAt: auctionEndsAt.toISOString(),
          startingBid,
          bidIncrement,
        },
      },
      ...notificationsChanged(users),
    ],
    { listingId },
  );
}

export function publishScheduleChange(listingId: string, users: string[]) {
  return publish(
    "auction.schedule_realtime_update_failed",
    [
      { channel: listingChannel(listingId), event: "auction-schedule-changed", payload: {} },
      ...notificationsChanged(users),
    ],
    { listingId },
  );
}
