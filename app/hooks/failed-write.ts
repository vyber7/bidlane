/**
 * Whether a failed write was definitely rejected or might have committed. An
 * uncertain write is settled only by replaying it with the same key; a rejected
 * write did not commit, so the user may change it and send a fresh write.
 */
export type FailedWriteOutcome = "rejected" | "uncertain";

/**
 * Classifies a failed write by its HTTP status (undefined when no response
 * arrived). Only a 4xx other than 408 (timeout) and 429 (rate limited) proves
 * the write did not commit. A 401 while replaying an earlier uncertain attempt
 * stays uncertain: authentication is refused before the write is read, so it
 * cannot settle the earlier attempt.
 */
export function classifyFailedWrite(status: number | undefined, { replaying }: { replaying: boolean }): FailedWriteOutcome {
  if (status === undefined || status < 400 || status >= 500) return "uncertain";
  if (status === 408 || status === 429) return "uncertain";
  if (status === 401 && replaying) return "uncertain";
  return "rejected";
}
