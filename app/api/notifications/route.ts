import { getNativeRepositories } from "@/server/platform/native-repositories";
import { getNotificationFeed } from "@/server/queries/notifications";
import { publishNotificationChanges } from "@/server/notifications/notifications";
import { notificationFeedQuerySchema, notificationReadSchema } from "@/domain/schemas/notifications";
import { route } from "@/app/api/route-adapter";
import type { NotificationSummary } from "@/domain/types/account";

export const GET = route({
  signIn: "user",
  query: notificationFeedQuerySchema,
  run: async ({ user, query }) => {
    if (query.summary === "1") {
      const unreadCount = await getNativeRepositories().notifications.unreadCount(user.id);
      return { ok: true as const, body: { userId: user.id, unreadCount } satisfies NotificationSummary };
    }
    const read = await getNotificationFeed(user.id, { cursor: query.cursor, unreadOnly: query.view === "unread" });
    return read.ok ? { ok: true as const, body: read.feed } : read;
  },
  refusals: { "invalid-cursor": [400, "Invalid notification cursor"] },
  respond: ({ body }) => Response.json(body, { headers: { "Cache-Control": "private, no-store" } }),
  failure: { event: "notification.load_failed", message: "Unable to load notifications" },
});

export const PATCH = route({
  signIn: "user",
  body: { schema: notificationReadSchema },
  run: async ({ user, body: scope }) => {
    const updated = await getNativeRepositories().notifications.markRead(user.id, scope, new Date());
    if (updated.count > 0) await publishNotificationChanges([user.id]);
    return { ok: true as const, updated: updated.count };
  },
  refusals: {},
  respond: ({ updated }) => Response.json({ updated }),
  failure: { event: "notification.read_failed", message: "Unable to mark notifications as read" },
});
