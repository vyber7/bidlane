import { createHash, randomBytes } from "node:crypto";
import { getNativeRepositories, withNativeTransaction } from "@/server/platform/native-repositories";
import { isDuplicateKey, isTransactionContention, verificationTransactionOptions } from "@/prisma/native/transaction-errors";
import { EmailProviderError, getEmailConfiguration, sendEmail } from "@/server/email/email";

export const verificationHash = (token: string) => createHash("sha256").update(token).digest("hex");

export type VerificationRequestOutcome =
  | { ok: true; status: "verified" | "sent" }
  | { ok: false; reason: "unavailable" | "cooldown" | "send-failed" | "busy" };

export async function requestEmailVerification(user: { id: string; email: string | null; emailVerified?: Date | null }): Promise<VerificationRequestOutcome> {
  if (user.emailVerified) return { ok: true, status: "verified" };
  const config = getEmailConfiguration();
  if (!config || !user.email) return { ok: false, reason: "unavailable" };
  const token = randomBytes(32).toString("hex");
  const now = new Date();
  const cooldown = { ok: false, reason: "cooldown" } as const;
  try {
    const refused = await withNativeTransaction(async (tx) => {
      const existing = await tx.emailVerifications.find(user.id);
      if (existing && existing.requestedAt.getTime() > now.getTime() - 60_000) return cooldown;
      await tx.emailVerifications.replace({
        id: user.id, email: user.email!, tokenHash: verificationHash(token), requestedAt: now,
        expiresAt: new Date(now.getTime() + 30 * 60_000),
      });
      return null;
    }, verificationTransactionOptions);
    if (refused) return refused;
  } catch (error) {
    if (isTransactionContention(error)) return { ok: false, reason: "busy" };
    // Concurrent first requests can race on the ObjectId primary key. MongoDB
    // does not always retry a duplicate-key upsert inside a transaction.
    if (isDuplicateKey(error)) {
      const existing = await getNativeRepositories().emailVerifications.find(user.id);
      if (existing && existing.requestedAt.getTime() > now.getTime() - 60_000) return cooldown;
    }
    throw error;
  }
  // A fragment keeps the token out of server access logs and Referer headers.
  // The page requires an explicit POST so link scanners cannot consume it.
  const url = new URL("/verify-email", config.origin);
  url.hash = `token=${token}`;
  try {
    // No idempotency key: each request mints a new token, so it is a new email.
    await sendEmail({
      from: config.from, to: [user.email], subject: "Verify your BidLane email",
      text: `Confirm your email address for BidLane:\n\n${url.href}\n\nThis link expires in 30 minutes and can be used once. If you didn’t request this, ignore this email.`,
    });
  } catch (error) {
    // A request that never reached the provider stays an unexpected failure.
    if (!(error instanceof EmailProviderError) || error.code === "network_error") throw error;
    return { ok: false, reason: "send-failed" };
  }
  return { ok: true, status: "sent" };
}

export type VerificationRejection = "invalid-link" | "already-used" | "account-changed";
export type VerificationOutcome = { ok: true } | { ok: false; reason: VerificationRejection | "busy" };

/** Thrown inside the transaction so a refusal rolls back its claim. */
class VerificationRefused extends Error {
  constructor(readonly reason: VerificationRejection) { super(reason); }
}

export async function confirmEmailVerification(token: string): Promise<VerificationOutcome> {
  try {
    await claimVerification(token);
    return { ok: true };
  } catch (error) {
    if (error instanceof VerificationRefused) return { ok: false, reason: error.reason };
    if (isTransactionContention(error)) return { ok: false, reason: "busy" };
    throw error;
  }
}

async function claimVerification(token: string) {
  const now = new Date();
  await withNativeTransaction(async (tx) => {
    const record = await tx.emailVerifications.findByTokenHash(verificationHash(token));
    if (!record || record.expiresAt <= now) throw new VerificationRefused("invalid-link");
    const claimed = await tx.emailVerifications.claim(record, now);
    if (claimed.count !== 1) throw new VerificationRefused("already-used");
    // Bind the proof to the exact address originally emailed, even if account
    // email editing is added later. Claim and update commit atomically.
    const updated = await tx.emailVerifications.verifyUser(record, now);
    if (updated.count !== 1) throw new VerificationRefused("account-changed");
  }, verificationTransactionOptions);
}
