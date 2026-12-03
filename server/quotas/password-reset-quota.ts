import { createHash } from "node:crypto";
import type { QuotaPolicy } from "./quota-admission";

const minute = 60_000;

/**
 * Password reset requests: 3 per address per 15 minutes, and 30 a minute from
 * everyone, which bounds the recovery email queue. The caller passes the
 * normalized address, stored only as a hash.
 */
export const passwordResetQuota: QuotaPolicy = {
  store: "passwordReset",
  bucketIds: "window-index",
  subjectIdentity: (email) => createHash("sha256").update(email).digest("hex"),
  global: [{ key: "global", limit: 30, windowMs: minute }],
  subject: [{ key: (identity) => `email:${identity}`, limit: 3, windowMs: 15 * minute }],
};
