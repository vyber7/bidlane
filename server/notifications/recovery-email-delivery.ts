import { getNativeRepositories } from "@/server/platform/native-repositories";
import { getEmailConfiguration } from "@/server/email/email";
import { resetHash, resetToken } from "@/server/auth/password-reset";
import { deliverEmails, type EmailKind, type EmailVerdict } from "@/server/email/email-outbox";
import {
  buildPasswordChangedEmail,
  buildPasswordResetEmail,
  resetEligibility,
  type RecoveryEmail,
  type ResetSkipReason,
} from "@/domain/email/recovery-email";
import type { LeasedRecoveryEmail } from "@/prisma/native/recovery";

const NAMESPACE = "recovery";
const DAY_MS = 86_400_000;

/** Why a recovery email was not sent. */
type RecoverySkipReason = ResetSkipReason | "unknown_kind";

/**
 * Password reset and password-changed emails, as a kind of the Email outbox.
 * A reset email carries a working reset link, so it is never stored: it is
 * rebuilt on every attempt from the reset and the server secret.
 */
function recoveryEmailKind(): EmailKind<LeasedRecoveryEmail, RecoveryEmail, RecoverySkipReason> {
  const { passwordResets, recoveryEmails, users } = getNativeRepositories();
  return {
    name: "recovery",
    store: recoveryEmails,
    // Storing the email would store a working reset link. Rebuild it instead.
    stability: "deterministic-rebuild",
    // Reset links expire 30 minutes after the request, so retry soon and briefly.
    maxAttempts: 5,
    backoffMs: (_attempt, retryAfterMs) => Math.max(30_000, retryAfterMs),
    async verdict(job, { now, delivery }): Promise<EmailVerdict<RecoveryEmail, RecoverySkipReason>> {
      if (job.kind === "CHANGED")
        return { send: true, namespace: NAMESPACE, email: buildPasswordChangedEmail({ from: delivery.from, to: job.email }) };
      if (job.kind !== "RESET") return { send: false, reason: "unknown_kind" };
      const reset = job.resetId ? await passwordResets.find(job.resetId) : null;
      const token = reset ? resetToken(reset.id, reset.nonce) : "";
      const eligibility = resetEligibility({
        job,
        reset,
        accounts: reset ? await users.passwordMatches(job.email) : [],
        tokenHash: resetHash(token),
        now,
      });
      if (!eligibility.eligible) return { send: false, reason: eligibility.reason };
      const { account } = eligibility;
      // Binds the reset to this account and session version, so a later
      // password change revokes it. Binding again is an idempotent match.
      const bound = await passwordResets.bind(eligibility.reset, now, account);
      if (bound.count !== 1) return { send: false, reason: "reset_superseded" };
      return {
        send: true,
        namespace: NAMESPACE,
        email: buildPasswordResetEmail({ from: delivery.from, to: account.email, origin: delivery.origin, token }),
      };
    },
  };
}

/**
 * The recovery scheduled job: housekeeping, then one batch of due recovery
 * emails through the Email outbox. Throws, touching nothing, when email or the
 * token derivation secret is not configured.
 */
export async function sendRecoveryEmails(batchSize?: number) {
  if (!getEmailConfiguration() || !process.env.NEXTAUTH_SECRET) throw new Error("Recovery email delivery is not configured");
  const { passwordResets, recoveryEmails } = getNativeRepositories();
  const now = Date.now();
  await passwordResets.deleteBefore(new Date(now - DAY_MS));
  await recoveryEmails.deleteCompletedBefore(new Date(now - 30 * DAY_MS));
  return deliverEmails(recoveryEmailKind(), batchSize);
}
