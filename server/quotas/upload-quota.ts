import type { QuotaPolicy } from "./quota-admission";

const hour = 3_600_000, day = 24 * hour;

/**
 * Upload attempts, including rejected files and provider errors: 40 an hour
 * and 100 a day per account, and 100 an hour and 500 a day from everyone,
 * which bounds cost even when an attacker rotates signed-in accounts. The
 * subject is the account id, which is not personal data and is stored as is.
 */
export const uploadQuota: QuotaPolicy = {
  store: "upload",
  bucketIds: "window-index",
  subjectIdentity: (userId) => userId,
  global: [
    { key: "global:hour", limit: 100, windowMs: hour },
    { key: "global:day", limit: 500, windowMs: day },
  ],
  subject: [
    { key: (userId) => `user:${userId}:hour`, limit: 40, windowMs: hour },
    { key: (userId) => `user:${userId}:day`, limit: 100, windowMs: day },
  ],
};
