import { MongoError, MongoServerError } from "mongodb";

export class TransactionRetryLimitError extends Error {
  constructor() {
    super("Transaction contention retry limit reached");
  }
}

/**
 * Contention: the attempt limit was reached, or a write conflicted with another
 * transaction. A duplicate key is never contention, even when the server labels
 * it transient: the commands that expect one decide how to retry it.
 */
export function isTransactionContention(error: unknown): boolean {
  return (
    error instanceof TransactionRetryLimitError ||
    (error instanceof MongoError &&
      !(error instanceof MongoServerError && error.code === 11000) &&
      !error.hasErrorLabel("UnknownTransactionCommitResult") &&
      error.hasErrorLabel("TransientTransactionError"))
  );
}

export function isDuplicateKey(error: unknown): boolean {
  return (
    error instanceof MongoServerError &&
    error.code === 11000 &&
    !error.hasErrorLabel("UnknownTransactionCommitResult")
  );
}
