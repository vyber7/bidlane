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
  /**
   * Starts the deduplication window: when the email was first handed to the
   * provider, or null before then. A table that records no first attempt gives
   * the row's creation time, which is never later, so the window can only
   * close early, never late.
   */
  firstAttemptAt: Date | null;
  /** The exact email saved before the first send, for saved-payload kinds; always null for deterministic-rebuild kinds. */
  savedEmail: Email | null;
}

/** A lease the outbox takes on a row: `token` holds it until `lockedUntil`, claimed at `now`. */
export type EmailLease = { now: Date; token: string; lockedUntil: Date };

/** Where emails come from and the origin their links point at, as configured. */
export type EmailDelivery = { from: string; origin: string };

/** The lease operations every email kind's table offers the outbox. */
export interface EmailOutboxStore<Row extends LeasedEmail<Email>, Email> {
  /** Rows due now, oldest first: pending and due, or sending with an expired lease. */
  candidates(now: Date, limit: number): Promise<Array<{ id: string }>>;
  /** Takes the lease with `token` until `lockedUntil` if the row is still due, counting an attempt. */
  claim(id: string, lease: EmailLease): Promise<{ count: number }>;
  /** Re-reads the row, or null when `token` no longer holds its lease. */
  findLeased(id: string, token: string): Promise<Row | null>;
  /** Records the outcome and releases the lease, only while `token` still holds it. */
  finish(id: string, token: string, outcome: EmailOutcome): Promise<{ count: number }>;
}

/** The table of a saved-payload kind also saves the exact email before the first send. */
export interface SavedPayloadEmailStore<Row extends LeasedEmail<Email>, Email> extends EmailOutboxStore<Row, Email> {
  /** Saves the exact email and the first-attempt time under the lease, before the first send. */
  prepare(id: string, token: string, email: Email, now: Date): Promise<{ count: number }>;
}
