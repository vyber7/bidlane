import { getNativeRepositories } from "@/server/platform/native-repositories";
import { notificationEmailVerdict, type NotificationSkipReason } from "@/domain/notifications/notifications";
import type { NotificationEmail } from "@/domain/notifications/outbid-email";
import type { LeasedNotificationEmail } from "@/prisma/native/notification-emails";
import { deliverEmails, type EmailKind } from "@/server/email/email-outbox";

/**
 * Outbid and ending-soon Notification emails, as a kind of the Email outbox.
 * Each Notification kind's email policy (`emailPolicy`) supplies the provider
 * key namespace, relevance and the email itself.
 */
function notificationEmailKind(): EmailKind<LeasedNotificationEmail, NotificationEmail, NotificationSkipReason> {
  const { notificationEmails } = getNativeRepositories();
  return {
    name: "notification",
    store: notificationEmails,
    // The Listing an email describes changes between attempts, so a rebuilt
    // email would differ. Save it before the first send instead.
    stability: "saved-payload",
    maxAttempts: 8,
    backoffMs: (attempt, retryAfterMs) => Math.max(Math.min(60_000 * 2 ** (attempt - 1), 1_800_000), retryAfterMs),
    async verdict(notification, { now, delivery }) {
      const listing = notification.listingId ? await notificationEmails.listing(notification.listingId) : null;
      return notificationEmailVerdict(notification, listing, delivery, now);
    },
  };
}

/** Delivers one batch of due Notification emails through the Email outbox. */
export function sendNotificationEmails(batchSize?: number) {
  return deliverEmails(notificationEmailKind(), batchSize);
}
