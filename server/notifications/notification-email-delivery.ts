import { randomUUID } from "node:crypto";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import type { NotificationEmailFinish } from "@/prisma/native/notification-emails";
import { logger } from "@/server/platform/logger";
import { emailPolicy } from "@/domain/notifications/notifications";
import { EmailProviderError, getEmailConfiguration, sendEmail } from "@/server/email/email";

const MAX_ATTEMPTS = 8;
const IDEMPOTENCY_WINDOW_MS = 23 * 60 * 60 * 1000;

export async function sendNotificationEmails(batchSize = 20) {
  const config = getEmailConfiguration();
  if (!config) throw new Error("Email delivery is not configured");
  const startedAt = Date.now();
  const limit = Math.min(Math.max(Math.trunc(batchSize), 1), 20);
  const { notificationEmails } = getNativeRepositories();
  const candidates = await notificationEmails.candidates(new Date(), limit);
  const summary = {
    checked: 0,
    sent: 0,
    skipped: 0,
    retried: 0,
    failed: 0,
    hasMore: candidates.length === limit,
  };

  for (const candidate of candidates) {
    if (Date.now() - startedAt >= 40000) {
      summary.hasMore = true;
      break;
    }
    const token = randomUUID();
    const now = new Date();
    const claimed = await notificationEmails.claim(candidate.id, now, token);
    if (claimed.count !== 1) continue;
    summary.checked += 1;
    const finish = (data: NotificationEmailFinish) => notificationEmails.finish(candidate.id, token, data);
    const skip = async (reason: string) => {
      await finish({ emailStatus: "SKIPPED", emailLastError: reason });
      summary.skipped += 1;
    };
    const fail = async (reason: string) => {
      await finish({ emailStatus: "FAILED", emailLastError: reason });
      summary.failed += 1;
    };
    try {
      const notification = await notificationEmails.find(candidate.id);
      if (!notification || notification.emailLockToken !== token) continue;
      if (notification.emailAttempts > MAX_ATTEMPTS) {
        await fail("attempts_exhausted");
        continue;
      }
      const policy = emailPolicy(notification.kind);
      if (!policy) {
        await skip("not_emailable");
        continue;
      }
      if (!notification.user?.email || notification.user[policy.preference] === false) {
        await skip("email_disabled_or_missing");
        continue;
      }
      // A provider may have accepted a timed-out request. Never resend after
      // its deduplication window, even following a long scheduler outage.
      if (
        notification.emailFirstAttemptAt &&
        now.getTime() - notification.emailFirstAttemptAt.getTime() >=
          IDEMPOTENCY_WINDOW_MS
      ) {
        await fail("idempotency_window_expired");
        continue;
      }
      let payload = notification.emailPayload;
      if (payload && payload.to[0] !== notification.user.email) {
        await skip("recipient_changed");
        continue;
      }
      // Relevance is checked on every attempt, so a retry never emails about
      // an Auction that is no longer Open.
      const listing = notification.emailListingId
        ? await notificationEmails.listing(notification.emailListingId)
        : null;
      const attempt = { userId: notification.userId, read: notification.readAt !== null, retry: payload !== null };
      if (!listing || !policy.isRelevant(listing, attempt, now)) {
        await skip("alert_no_longer_relevant");
        continue;
      }
      if (!payload) {
        payload = policy.email(listing, { ...config, to: notification.user.email });
        // Freeze the recipient and content before HTTP. Retries must use the
        // same payload as well as the same provider idempotency key.
        const prepared = await notificationEmails.prepare(candidate.id, token, payload, now);
        if (prepared.count !== 1) continue;
      }
      const providerId = await sendEmail(payload, `${policy.namespace}/${notification.id}`);
      const completed = await finish({
        emailStatus: "SENT",
        emailSentAt: new Date(),
        emailProviderId: providerId,
        emailLastError: null,
      });
      if (completed.count === 1) summary.sent += 1;
    } catch (error) {
      if (!(error instanceof EmailProviderError)) {
        // A database failure after provider acceptance leaves the lease and
        // immutable payload intact for an idempotent recovery attempt.
        logger.warn("notification.email_processing_failed", {
          notificationId: candidate.id,
        });
        summary.failed += 1;
        continue;
      }
      const attempts = await notificationEmails.attempts(candidate.id) ?? MAX_ATTEMPTS;
      const retry = error.retryable && attempts < MAX_ATTEMPTS;
      const delay = Math.max(
        Math.min(60000 * 2 ** (attempts - 1), 1800000),
        error.retryAfterMs,
      );
      await finish({
        emailStatus: retry ? "PENDING" : "FAILED",
        emailLastError: error.code,
        emailNextAttemptAt: retry ? new Date(Date.now() + delay) : null,
      });
      if (retry) summary.retried += 1;
      else summary.failed += 1;
      if (error.stopBatch) {
        summary.hasMore = true;
        break;
      }
    }
  }
  return summary;
}
