import { notificationsChanged, publish } from "@/server/realtime/server";
import { matchesSearch, searchableText } from "@/domain/auction/saved-search";
import type { AuthoredListing } from "@/prisma/native/listing-authoring";
import { searchNotification, type NotificationDraft } from "@/domain/notifications/notifications";
import type { NativeRepositories } from "@/prisma/native/repositories";

// Call within the transaction that changes auction state. Stable event keys
// and insert-only writes preserve both the original event and its read timestamp.
export async function saveNotifications(
  tx: Pick<NativeRepositories, "notifications">,
  notifications: NotificationDraft[],
) {
  for (const item of notifications) {
    await tx.notifications.insertOnce(item);
  }
  return [...new Set(notifications.map((item) => item.userId))];
}

// Approval may match many buyers. Stream only accounts with saved searches
// and insert matches in batches within the same transaction as the decision.
export async function saveSearchMatches(
  tx: Pick<NativeRepositories, "notifications" | "savedSearches">,
  listing: AuthoredListing,
  now: Date,
) {
  const text = searchableText(listing);
  const noReserve = listing.reservePrice === null;
  const users: string[] = [];
  let batch: NotificationDraft[] = [];
  for await (const buyer of tx.savedSearches.candidates(listing.userId, noReserve)) {
    if (!buyer.searches.some(search => matchesSearch(text, noReserve, search))) continue;
    batch.push(searchNotification(listing, buyer.userId, buyer.email, now));
    if (batch.length === 250) {
      users.push(...await tx.notifications.insertBatchOnce(batch));
      batch = [];
    }
  }
  if (batch.length) users.push(...await tx.notifications.insertBatchOnce(batch));
  return users;
}

export async function publishNotificationChanges(userIds: string[]) {
  await publish("notification.realtime_update_failed", notificationsChanged(userIds));
}
