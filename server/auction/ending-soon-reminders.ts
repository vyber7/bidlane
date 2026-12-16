import { getNativeRepositories } from "@/server/platform/native-repositories";
import { endingSoonNotifications } from "@/domain/notifications/notifications";
import { queueReminderBatch } from "@/server/notifications/reminder-batch";

export const ENDING_SOON_WINDOW_MS = 60 * 60 * 1000;
export async function queueEndingSoonReminders(now = new Date(), batchSize = 100) {
  const windowEnd = new Date(now.getTime() + ENDING_SOON_WINDOW_MS);
  return queueReminderBatch({
    batchSize,
    candidates: limit => getNativeRepositories().auctions.reminderCandidates(now, windowEnd, limit),
    async claim(tx, id) {
      const listing = await tx.auctions.claimReminder(id, now, windowEnd);
      return listing && endingSoonNotifications(listing, now);
    },
    failureEvent: "auction.reminder_failed",
  });
}
