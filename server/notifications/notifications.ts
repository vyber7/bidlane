import { notificationsChanged, publish } from "@/app/libs/realtime/server";
import type { NotificationDraft } from "@/domain/notifications/notifications";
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

export async function publishNotificationChanges(userIds: string[]) {
  await publish("notification.realtime_update_failed", notificationsChanged(userIds));
}
