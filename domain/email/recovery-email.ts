// Recovery emails (password reset links and password-changed notices): who may
// receive a reset link, and the emails themselves. Pure, so the recovery email
// kind of the Email outbox can ask on every attempt and rebuild identically.

/** A recovery email, rebuilt on every attempt and never stored: a reset email carries a working link. */
export type RecoveryEmail = {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
};

/** What a queued recovery email is: a password reset link, or a notice that the password changed. */
export type RecoveryEmailKind = "RESET" | "CHANGED";

export function isRecoveryEmailKind(value: unknown): value is RecoveryEmailKind {
  return value === "RESET" || value === "CHANGED";
}

/** The password reset a reset email was queued for, as it is now. */
export interface PasswordResetState {
  id: string;
  nonce: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  /** The account the reset was bound to by an earlier attempt, or null. */
  userId: string | null;
  sessionVersion: string | null;
}

/** An account whose address matches the requested one, ignoring case. */
export interface PasswordAccount {
  id: string;
  email: string | null;
  hashedPassword: string | null;
  sessionVersion: string | null;
}

export type ResetSkipReason =
  | "reset_not_found"
  | "reset_superseded"
  | "reset_used"
  | "reset_expired"
  | "no_eligible_account"
  | "account_changed"
  | "token_mismatch";

export type ResetEligibility =
  | { eligible: false; reason: ResetSkipReason }
  | {
      eligible: true;
      /** The reset the email is for, to bind to the account. */
      reset: PasswordResetState;
      account: { userId: string; email: string; sessionVersion: string };
    };

/**
 * Whether a queued reset email may still be sent, and to which account. Asked
 * on every attempt. The reset must be the one queued (same nonce), unused and
 * unexpired. Exactly one account may match: never choose between legacy
 * accounts whose addresses differ only by case, and never reset a
 * connected-only account. A reset an earlier attempt bound to an account stays
 * with that account and its session version, so a password change since then
 * revokes it. `tokenHash` is the hash of the token derived for this reset; it
 * must match the stored hash.
 */
export function resetEligibility({
  job,
  reset,
  accounts,
  tokenHash,
  now,
}: {
  job: { nonce: string | null };
  reset: PasswordResetState | null;
  accounts: PasswordAccount[];
  tokenHash: string;
  now: Date;
}): ResetEligibility {
  if (!reset) return { eligible: false, reason: "reset_not_found" };
  if (reset.nonce !== job.nonce) return { eligible: false, reason: "reset_superseded" };
  if (reset.usedAt) return { eligible: false, reason: "reset_used" };
  if (reset.expiresAt <= now) return { eligible: false, reason: "reset_expired" };
  const account = accounts.length === 1 ? accounts[0] : null;
  if (!account?.hashedPassword || !account.email) return { eligible: false, reason: "no_eligible_account" };
  const sessionVersion = account.sessionVersion ?? "";
  if (reset.userId && (reset.userId !== account.id || (reset.sessionVersion ?? "") !== sessionVersion))
    return { eligible: false, reason: "account_changed" };
  if (tokenHash !== reset.tokenHash) return { eligible: false, reason: "token_mismatch" };
  return { eligible: true, reset, account: { userId: account.id, email: account.email, sessionVersion } };
}

const RESET_NOTE =
  "This link expires 30 minutes after your request and can be used once. If you didn’t request this, ignore this email. Your password has not changed.";

/** The password reset email. Its link carries the token in the fragment, so it never reaches server logs. */
export function buildPasswordResetEmail({
  from,
  to,
  origin,
  token,
}: {
  from: string;
  to: string;
  origin: string;
  token: string;
}): RecoveryEmail {
  const url = new URL("/reset-password", origin);
  url.hash = `token=${token}`;
  return {
    from,
    to: [to],
    subject: "Reset your BidLane password",
    text: `Reset your BidLane password:\n\n${url.href}\n\n${RESET_NOTE}`,
    html: `<p>Reset your BidLane password.</p><p><a href="${url.href}">Choose a new password</a></p><p>${RESET_NOTE}</p>`,
  };
}

const CHANGED_NOTICE =
  "Your BidLane password was changed and existing sessions were signed out. If you did not make this change, request a new password reset and contact support@bidlane.net immediately.";

/** The password-changed notice. It carries no link, token or password. */
export function buildPasswordChangedEmail({ from, to }: { from: string; to: string }): RecoveryEmail {
  return { from, to: [to], subject: "Your BidLane password was changed", text: CHANGED_NOTICE, html: `<p>${CHANGED_NOTICE}</p>` };
}
