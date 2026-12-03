import type { EmailOutcome } from "@/domain/email/email-outbox";

/** What one email table calls each field of its Email outbox state. */
export interface EmailOutboxFieldNames {
  status: string;
  lockToken: string;
  lockedUntil: string;
  nextAttemptAt: string;
  lastError: string;
  sentAt: string;
  providerId: string;
}

/**
 * The lease filter and finish update every email table shares, written once
 * over the table's own field names so the tables cannot drift apart.
 */
export function emailOutboxFields(names: EmailOutboxFieldNames) {
  return {
    /** Matches a row only while `token` holds its lease. Combine it with the row's id. */
    heldBy(token: string) {
      return { [names.status]: "SENDING", [names.lockToken]: token };
    },
    /** Records `outcome` and releases the lease. Only a pending row keeps a next attempt time. */
    finished(outcome: EmailOutcome): Record<string, unknown> {
      const release = { [names.lockToken]: null, [names.lockedUntil]: null };
      switch (outcome.status) {
        case "SENT":
          return {
            ...release,
            [names.status]: outcome.status,
            [names.sentAt]: outcome.sentAt,
            [names.providerId]: outcome.providerId,
            [names.lastError]: null,
          };
        case "PENDING":
          return {
            ...release,
            [names.status]: outcome.status,
            [names.lastError]: outcome.reason,
            [names.nextAttemptAt]: outcome.nextAttemptAt,
          };
        default:
          return {
            ...release,
            [names.status]: outcome.status,
            [names.lastError]: outcome.reason,
            [names.nextAttemptAt]: null,
          };
      }
    },
  };
}
