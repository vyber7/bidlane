import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { runCommandTransaction } from "@/server/platform/command-transaction";
import { getEmailConfiguration } from "@/server/email/email";
import { admitQuota, type QuotaPolicy } from "@/server/quotas/quota-admission";
import { normalizeEmail } from "@/domain/utils/email";

export const RESET_REQUEST_MESSAGE = "If an eligible account exists, you’ll receive a password reset email shortly. If you use Google or GitHub, continue with that sign-in method.";
export const resetHash = (value: string) => createHash("sha256").update(value).digest("hex");
export function resetToken(id: string, nonce: string) {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("Recovery is not configured");
  // The queue can derive the token using the server secret without storing
  // a plaintext recovery link. A database-only leak cannot reconstruct it.
  return createHmac("sha256", secret).update(`bidlane:password-reset:${id}:${nonce}`).digest("hex");
}

/**
 * Password reset requests: 3 per address per 15 minutes, and 30 a minute from
 * everyone, which bounds the recovery email queue. The address is stored only
 * as a hash.
 */
export const passwordResetQuota: QuotaPolicy = {
  store: "passwordReset",
  bucketIds: "window-index",
  hashSubject: resetHash,
  global: [{ key: "global", limit: 30, windowMs: 60_000 }],
  subject: [{ key: (emailHash) => `email:${emailHash}`, limit: 3, windowMs: 15 * 60_000 }],
};

export type PasswordResetRequestOutcome = { ok: true } | { ok: false; reason: "unavailable" | "busy" };

/** Throttled requests succeed silently, so the answer never depends on the account. */
export async function requestPasswordReset(email: string): Promise<PasswordResetRequestOutcome> {
  email = normalizeEmail(email);
  if (!getEmailConfiguration() || !process.env.NEXTAUTH_SECRET) {
    return { ok: false, reason: "unavailable" };
  }
  const now = new Date();
  // A throttled request answers exactly like an accepted one.
  if (!(await admitQuota(passwordResetQuota, email, now.getTime())).admitted) return { ok: true };
  const id = resetHash(email);
  const nonce = randomBytes(32).toString("hex");
  const data = {
    email, nonce, tokenHash: resetHash(resetToken(id, nonce)), requestedAt: now,
    expiresAt: new Date(now.getTime() + 30 * 60_000), userId: null, sessionVersion: null, usedAt: null,
  };
  // Identical work for known, unknown, and connected-only accounts. Account
  // lookup and provider latency occur in the scheduled delivery worker.
  return runCommandTransaction(async (tx) => {
    await tx.passwordResets.replace({ id, ...data });
    await tx.recoveryEmails.enqueue({ id: randomUUID(), email, kind: "RESET", resetId: id, nonce, nextAttemptAt: now });
    return { ok: true } as const;
  });
}

export type PasswordResetOutcome = { ok: true } | { ok: false; reason: "invalid-link" | "busy" };

const invalidLink = { ok: false, reason: "invalid-link" } as const;

/** A refusal rolls back the claim, so the link stays usable if the refusal was temporary. */
export async function resetPassword(token: string, password: string): Promise<PasswordResetOutcome> {
  const tokenHash = resetHash(token);
  const record = await getNativeRepositories().passwordResets.findByTokenHash(tokenHash);
  if (!record || !record.userId || record.usedAt || record.expiresAt <= new Date()) return invalidLink;
  const userId = record.userId;
  // Reject invalid links before performing expensive password hashing.
  const hashedPassword = await bcrypt.hash(password, 12);
  return runCommandTransaction(async (tx) => {
    const now = new Date();
    const claimed = await tx.passwordResets.claim({ id: record.id, tokenHash, nonce: record.nonce }, now);
    if (claimed.count !== 1) return invalidLink;
    const user = await tx.recoveryUsers.find(userId);
    if (!user?.hashedPassword || !user.email || normalizeEmail(user.email) !== normalizeEmail(record.email) || (user.sessionVersion ?? "") !== (record.sessionVersion ?? "")) return invalidLink;
    const updated = await tx.recoveryUsers.updatePassword(
      { id: user.id, email: user.email, hashedPassword: user.hashedPassword },
      { hashedPassword, sessionVersion: randomBytes(32).toString("hex") }, now,
    );
    if (updated.count !== 1) return invalidLink;
    await tx.recoveryEmails.enqueue({ id: randomUUID(), email: user.email, kind: "CHANGED", nextAttemptAt: now });
    return { ok: true } as const;
  });
}
