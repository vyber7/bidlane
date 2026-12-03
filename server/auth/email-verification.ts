import { createHash, randomBytes } from "node:crypto";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { runCommandTransaction } from "@/server/platform/command-transaction";
import { isDuplicateKey } from "@/prisma/native/transaction-errors";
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
    const stored = await runCommandTransaction(async (tx) => {
      const existing = await tx.emailVerifications.find(user.id);
      if (existing && existing.requestedAt.getTime() > now.getTime() - 60_000) return cooldown;
      await tx.emailVerifications.replace({
        id: user.id, email: user.email!, tokenHash: verificationHash(token), requestedAt: now,
        expiresAt: new Date(now.getTime() + 30 * 60_000),
      });
      return { ok: true } as const;
    });
    if (!stored.ok) return stored;
  } catch (error) {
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

/** A refusal rolls back the claim, so a valid link still works later. */
export function confirmEmailVerification(token: string): Promise<VerificationOutcome> {
  const now = new Date();
  const refuse = (reason: VerificationRejection) => ({ ok: false, reason }) as const;
  return runCommandTransaction(async (tx): Promise<VerificationOutcome> => {
    const record = await tx.emailVerifications.findByTokenHash(verificationHash(token));
    if (!record || record.expiresAt <= now) return refuse("invalid-link");
    const claimed = await tx.emailVerifications.claim(record, now);
    if (claimed.count !== 1) return refuse("already-used");
    // Bind the proof to the exact address originally emailed, even if account
    // email editing is added later. Claim and update commit atomically.
    const updated = await tx.emailVerifications.verifyUser(record, now);
    if (updated.count !== 1) return refuse("account-changed");
    return { ok: true };
  });
}
