import { createHash, randomUUID } from "node:crypto";
import type { EmailOutboxStore, LeasedEmail, SavedPayloadEmailStore } from "@/domain/email/email-outbox";
import { logger } from "@/server/platform/logger";
import { EmailProviderError, getEmailConfiguration, sendEmail, type EmailMessage } from "./email";

/**
 * The Email outbox: the one place emails queued in the database are delivered.
 *
 * Every email kind gets the same guarantees. Exactly one worker sends each
 * email, because a row is claimed under a lock token and a 2-minute lease and
 * every write after that is fenced on the token. A batch claims at most 20
 * rows and stops claiming after 40 seconds. Attempts are counted when a row is
 * claimed. Nothing is sent once 23 hours have passed since the first send
 * attempt, the provider's deduplication window, even after a long outage.
 * Retryable provider errors back off on the kind's schedule; a rate limit ends
 * the batch. An unexpected error releases the row back to pending after a
 * short delay, or, when even that write fails, leaves it for lease expiry.
 *
 * A kind supplies only what is its own: its table, its retry settings, whether
 * an email is still worth sending (asked on every attempt) and how to build it.
 *
 * **How an email stays identical across retries is a deliberate per-kind
 * choice, not drift. Do not unify it.** A retry must repeat the exact request
 * under the same provider key, since the provider may already have accepted a
 * timed-out attempt.
 * - `saved-payload`: the exact recipient and content are saved under the lease
 *   before the first send, and every retry reuses them with the key
 *   `namespace/id`. Notification emails use this, because the Listing they
 *   describe changes between attempts, so a rebuilt email would differ.
 * - `deterministic-rebuild`: nothing is stored. The email is rebuilt from
 *   deterministic inputs on each attempt, and the key `namespace/id/sha256`
 *   includes a hash of it, so a rebuild that changes anything gets a new key
 *   instead of a silent duplicate. Recovery emails use this, because a reset
 *   email carries a working password reset link, which must never be stored.
 */

const MAX_BATCH_SIZE = 20;
const BATCH_BUDGET_MS = 40_000;
const LEASE_MS = 120_000;
const DEDUPLICATION_WINDOW_MS = 23 * 60 * 60 * 1000;
const UNEXPECTED_ERROR_DELAY_MS = 60_000;

/** Whether a kind's email is still worth sending now, and if so the email and its key namespace. */
export type EmailVerdict<Email> =
  | { send: false; reason: string }
  | { send: true; namespace: string; email: Email };

/** How a kind's emails stay identical across retries. See the module documentation. */
export type EmailStability<Row extends LeasedEmail<Email>, Email> =
  | { stability: "saved-payload"; store: SavedPayloadEmailStore<Row, Email> }
  | { stability: "deterministic-rebuild"; store: EmailOutboxStore<Row, Email> };

export type EmailKind<Row extends LeasedEmail<Email>, Email extends EmailMessage> = EmailStability<Row, Email> & {
  /** Names the kind in logs. */
  name: string;
  /** Attempts allowed, counting the first. */
  maxAttempts: number;
  /** The delay before retrying after `attempt` failed, given the provider's retry-after. */
  backoffMs(attempt: number, retryAfterMs: number): number;
  /** Asked on every attempt, retries included, before anything is sent. */
  verdict(row: Row, context: { now: Date; delivery: { from: string; origin: string } }): Promise<EmailVerdict<Email>>;
};

export interface EmailBatchSummary {
  checked: number;
  sent: number;
  skipped: number;
  retried: number;
  failed: number;
  /** More rows may be due: the batch filled, ran out of time or was rate limited. */
  hasMore: boolean;
}

/** Delivers one batch of a kind's due emails. Throws, claiming nothing, when email is not configured. */
export async function deliverEmails<Row extends LeasedEmail<Email>, Email extends EmailMessage>(
  kind: EmailKind<Row, Email>,
  batchSize = MAX_BATCH_SIZE,
): Promise<EmailBatchSummary> {
  const delivery = getEmailConfiguration();
  if (!delivery) throw new Error("Email delivery is not configured");
  const startedAt = Date.now();
  const limit = Math.min(Math.max(Math.trunc(batchSize), 1), MAX_BATCH_SIZE);
  const { store } = kind;
  const candidates = await store.candidates(new Date(), limit);
  const summary: EmailBatchSummary = {
    checked: 0,
    sent: 0,
    skipped: 0,
    retried: 0,
    failed: 0,
    hasMore: candidates.length === limit,
  };

  for (const { id } of candidates) {
    if (Date.now() - startedAt >= BATCH_BUDGET_MS) {
      summary.hasMore = true;
      break;
    }
    const token = randomUUID();
    const now = new Date();
    const claimed = await store.claim(id, { now, token, lockedUntil: new Date(now.getTime() + LEASE_MS) });
    if (claimed.count !== 1) continue;
    summary.checked += 1;
    let row: Row | null = null;
    try {
      row = await store.findLeased(id, token);
      if (!row) continue;
      if (row.attempts > kind.maxAttempts) {
        await store.finish(id, token, { status: "FAILED", reason: "attempts_exhausted" });
        summary.failed += 1;
        continue;
      }
      // The provider may have accepted a timed-out request. Never resend after
      // its deduplication window, even following a long scheduler outage.
      if (row.firstAttemptAt && now.getTime() - row.firstAttemptAt.getTime() >= DEDUPLICATION_WINDOW_MS) {
        await store.finish(id, token, { status: "FAILED", reason: "idempotency_window_expired" });
        summary.failed += 1;
        continue;
      }
      const verdict = await kind.verdict(row, { now, delivery });
      if (!verdict.send) {
        await store.finish(id, token, { status: "SKIPPED", reason: verdict.reason });
        summary.skipped += 1;
        continue;
      }
      let key = `${verdict.namespace}/${id}`;
      if (kind.stability === "saved-payload") {
        if (!row.savedEmail) {
          // Save the exact email before HTTP, so every retry repeats it.
          const prepared = await kind.store.prepare(id, token, verdict.email, now);
          if (prepared.count !== 1) continue;
        }
      } else {
        key += `/${createHash("sha256").update(JSON.stringify(verdict.email)).digest("hex")}`;
      }
      const providerId = await sendEmail(verdict.email, key);
      const finished = await store.finish(id, token, { status: "SENT", sentAt: new Date(), providerId });
      if (finished.count === 1) summary.sent += 1;
    } catch (error) {
      if (!(error instanceof EmailProviderError)) {
        await releaseAfterUnexpectedError(kind, id, token, error);
        summary.failed += 1;
        continue;
      }
      // Provider errors are thrown only by the send, after the row was read.
      const attempts = row?.attempts ?? kind.maxAttempts;
      const retry = error.retryable && attempts < kind.maxAttempts;
      await store.finish(
        id,
        token,
        retry
          ? {
              status: "PENDING",
              reason: error.code,
              nextAttemptAt: new Date(Date.now() + kind.backoffMs(attempts, error.retryAfterMs)),
            }
          : { status: "FAILED", reason: error.code },
      );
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

/**
 * Returns the row to pending after a short delay. The failure already counted
 * as an attempt when the row was claimed. When this write fails too, lease
 * expiry makes the row due again. Either way the retry is identical, so the
 * provider deduplicates an email it already accepted. Errors here can carry
 * personal data, so only their type is logged.
 */
async function releaseAfterUnexpectedError<Row extends LeasedEmail<Email>, Email extends EmailMessage>(
  kind: EmailKind<Row, Email>,
  id: string,
  token: string,
  error: unknown,
) {
  const errorType = error instanceof Error ? error.name : typeof error;
  logger.warn(`${kind.name}.email_processing_failed`, { id, errorType });
  try {
    await kind.store.finish(id, token, {
      status: "PENDING",
      reason: "unexpected_error",
      nextAttemptAt: new Date(Date.now() + UNEXPECTED_ERROR_DELAY_MS),
    });
  } catch (releaseError) {
    logger.warn(`${kind.name}.email_release_failed`, {
      id,
      errorType: releaseError instanceof Error ? releaseError.name : typeof releaseError,
    });
  }
}
