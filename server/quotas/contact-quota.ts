import { createHash } from "node:crypto";
import type { QuotaPolicy } from "./quota-admission";

const minute = 60_000;

/**
 * Contact form messages: 3 per sender per 15 minutes, and 30 a minute from
 * everyone, which also limits senders who rotate addresses. The sender is
 * their email address, stored only as a hash; forwarding headers are not
 * trusted as client identity.
 */
export const contactQuota: QuotaPolicy = {
  store: "contact",
  bucketIds: "window-index",
  subjectIdentity: (email) => createHash("sha256").update(email.toLowerCase()).digest("hex"),
  global: [{ key: "global", limit: 30, windowMs: minute }],
  subject: [{ key: (identity) => `email:${identity}`, limit: 3, windowMs: 15 * minute }],
};
