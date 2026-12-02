import { getNativeRepositories } from "@/server/platform/native-repositories";
import type { NotificationFeed } from "@/domain/types/account";

export type NotificationFeedOutcome = { ok: true; feed: NotificationFeed } | { ok: false; reason: "invalid-cursor" };

/** One page of the user's notifications, refused when the cursor is not one of theirs. */
export async function getNotificationFeed(userId: string, { cursor, unreadOnly = false }: { cursor?: string; unreadOnly?: boolean } = {}): Promise<NotificationFeedOutcome> {
  const { notifications } = getNativeRepositories();
  const anchor = cursor ? await notifications.anchor(userId, cursor) : null;
  if (cursor && !anchor) return { ok: false, reason: "invalid-cursor" };
  const [items, total, unreadCount] = await Promise.all([
    notifications.list(userId, unreadOnly, anchor),
    notifications.count(userId),
    notifications.unreadCount(userId),
  ]);
  const feed = {
    items: items.slice(0, 50).map(({ id, kind, title, message, createdAt, readAt, href, actionLabel, tone }) => ({
      id, kind, title, message, createdAt: createdAt.toISOString(), readAt: readAt?.toISOString() ?? null, href, actionLabel, tone,
    })), total, unreadCount, nextCursor: items.length > 50 ? items[49].id : null,
  };
  return { ok: true, feed };
}
