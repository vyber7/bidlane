import { getNativeRepositories } from "@/server/platform/native-repositories";
import { runCommandTransaction } from "@/server/platform/command-transaction";
import { logger } from "@/server/platform/logger";
import { endingSoonNotifications } from "@/domain/notifications/notifications";
import { publishNotificationChanges, saveNotifications } from "@/server/notifications/notifications";

export const ENDING_SOON_WINDOW_MS = 60 * 60 * 1000;
export async function queueEndingSoonReminders(now = new Date(), batchSize = 100) {
  const startedAt = Date.now();
  const limit = Math.min(Math.max(Math.trunc(batchSize), 1), 100);
  const windowEnd = new Date(now.getTime() + ENDING_SOON_WINDOW_MS);
  const candidates = await getNativeRepositories().auctions.reminderCandidates(now, windowEnd, limit);
  const summary = { checked: 0, queued: 0, skipped: 0, failed: 0, hasMore: candidates.length === limit };
  for (const { id } of candidates) {
    if (Date.now() - startedAt >= 40000) {
      summary.hasMore = true;
      break;
    }
    summary.checked += 1;
    try {
      const queued = await runCommandTransaction(async (tx) => {
        // Claim and persist together: a crash cannot lose or duplicate reminders.
        const listing = await tx.auctions.claimReminder(id, now, windowEnd);
        if (!listing) return { ok: false, reason: "not-due" } as const;
        return { ok: true, users: await saveNotifications(tx, endingSoonNotifications(listing, now)) } as const;
      }, {
        // A contended reminder is retried by the next run, like any other failure.
        onContention: () => { throw new Error("Ending-soon reminder met transaction contention"); },
        afterCommit: ({ users }) => publishNotificationChanges(users),
      });
      if (queued.ok) summary.queued += 1;
      else summary.skipped += 1;
    } catch (error) {
      summary.failed += 1;
      logger.error("auction.reminder_failed", error, { listingId: id });
    }
  }
  return summary;
}
