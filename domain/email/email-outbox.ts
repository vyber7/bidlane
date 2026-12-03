// The lease contract between the Email outbox (server/email/email-outbox) and
// each email kind's table. Types only, so the data layer can implement it.

/** How one delivery attempt ended. The store records it under the lease and releases the lease. */
export type EmailOutcome =
  | { status: "SENT"; sentAt: Date; providerId: string }
  | { status: "SKIPPED" | "FAILED"; reason: string }
  | { status: "PENDING"; reason: string; nextAttemptAt: Date };

/** What the outbox itself reads about a row it holds the lease on. */
export interface LeasedEmail<Email> {
  id: string;
  /** Delivery attempts so far, counting the claim that took this lease. */
  attempts: number;
  /** When the email was first handed to the provider, or null before then. Starts the deduplication window. */
  firstAttemptAt: Date | null;
  /** The exact email saved before the first send, for saved-payload kinds; otherwise null. */
  savedEmail: Email | null;
}

/** The lease operations every email kind's table offers the outbox. */
export interface EmailOutboxStore<Row extends LeasedEmail<Email>, Email> {
  /** Rows due now, oldest first: pending and due, or sending with an expired lease. */
  candidates(now: Date, limit: number): Promise<Array<{ id: string }>>;
  /** Takes the lease with `token` until `lockedUntil` if the row is still due, counting an attempt. */
  claim(id: string, lease: { now: Date; token: string; lockedUntil: Date }): Promise<{ count: number }>;
  /** Re-reads the row, or null when `token` no longer holds its lease. */
  findLeased(id: string, token: string): Promise<Row | null>;
  /** Saves the exact email and the first-attempt time under the lease, before the first send. */
  prepare(id: string, token: string, email: Email, now: Date): Promise<{ count: number }>;
  /** Records the outcome and releases the lease, only while `token` still holds it. */
  finish(id: string, token: string, outcome: EmailOutcome): Promise<{ count: number }>;
}
