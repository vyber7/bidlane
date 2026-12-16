import { scheduleNotification, startingSoonNotifications } from "@/domain/notifications/notifications";
import { saveNotifications, publishNotificationChanges } from "@/server/notifications/notifications";
import { runCommandTransaction } from "@/server/platform/command-transaction";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { logger } from "@/server/platform/logger";
import { dueOpening, openAuction, publishOpening, publishScheduleChange } from "./auction-opening";

// Never trust a client clock or the job's candidate list. Read the current
// schedule and approval again inside the same transaction as the opening.
export async function openScheduledAuction(listingId: string, now = new Date()) {
  return runCommandTransaction(
    async (tx) => {
      const listing = await tx.auctions.find(listingId);
      const due = listing && dueOpening(listing, now);
      if (!listing || !due) return { ok: false, reason: "not-due" } as const;
      const { scheduleId, terms } = due;
      // If the entire bidding window was missed, never announce a closed
      // auction as Live. Keep Approval and let the seller choose new times.
      if (terms.auctionEndsAt <= now) {
        if (!(await tx.auctions.clearSchedule(listing, now))) return { ok: false, reason: "not-due" } as const;
        const notice = scheduleNotification(listing, scheduleId, "missed", now);
        return { ok: true, terms: null, notificationUsers: await saveNotifications(tx, [notice]) } as const;
      }
      const result = await openAuction(tx, listing, terms, now);
      return result.ok ? { ...result, terms } : result;
    },
    {
      afterCommit: ({ terms, notificationUsers }) =>
        terms
          ? publishOpening(listingId, terms, notificationUsers)
          : publishScheduleChange(listingId, notificationUsers),
    },
  );
}

function queueStartingReminder(id: string, now: Date, windowEnd: Date) {
  return runCommandTransaction(
    async (tx) => {
      const listing = await tx.auctions.claimStartingReminder(id, now, windowEnd);
      if (!listing) return { ok: false, reason: "not-due" } as const;
      const users = await saveNotifications(tx, startingSoonNotifications(listing, now));
      return { ok: true, users } as const;
    },
    { afterCommit: ({ users }) => publishNotificationChanges(users) },
  );
}

export async function openScheduledAuctions(at?: Date) {
  const began = Date.now();
  const now = at ?? new Date(began);
  const windowEnd = new Date(now.getTime() + 3600000);
  const candidates = await getNativeRepositories().auctions.scheduledActions(now, windowEnd, 100);
  const summary = {
    checked: 0,
    opened: 0,
    reminded: 0,
    missed: 0,
    skipped: 0,
    failed: 0,
    hasMore: candidates.length === 100,
  };
  for (const { id, due } of candidates) {
    if (Date.now() - began >= 40000) {
      summary.hasMore = true;
      break;
    }
    summary.checked++;
    try {
      // A slow batch may reach the deadline before it reaches this listing.
      const current = at ?? new Date();
      const result = due
        ? await openScheduledAuction(id, current)
        : await queueStartingReminder(id, current, windowEnd);
      if (result.ok) {
        if (!("terms" in result)) summary.reminded++;
        else if (result.terms) summary.opened++;
        else summary.missed++;
      } else if (result.reason === "busy") summary.failed++;
      else summary.skipped++;
    } catch (error) {
      summary.failed++;
      logger.error("auction.scheduled_start_failed", error, { listingId: id });
    }
  }
  return summary;
}
