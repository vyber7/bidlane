import { describe, expect, it } from "vitest";
import {
  buildPasswordChangedEmail,
  buildPasswordResetEmail,
  resetEligibility,
  type PasswordAccount,
  type PasswordResetState,
} from "./recovery-email";

const now = new Date("2026-11-03T12:00:00Z");
const job = { email: "User@example.com", resetId: "reset-id", nonce: "nonce" };
const reset = (change: Partial<PasswordResetState> = {}): PasswordResetState => ({
  id: "reset-id",
  nonce: "nonce",
  tokenHash: "derived-hash",
  expiresAt: new Date(now.getTime() + 1_800_000),
  usedAt: null,
  userId: null,
  sessionVersion: null,
  ...change,
});
const account = (change: Partial<PasswordAccount> = {}): PasswordAccount => ({
  id: "user",
  email: "user@example.com",
  hashedPassword: "hash",
  sessionVersion: null,
  ...change,
});
const check = (
  options: { reset?: PasswordResetState | null; accounts?: PasswordAccount[]; tokenHash?: string } = {},
) =>
  resetEligibility({
    job,
    reset: options.reset === undefined ? reset() : options.reset,
    accounts: options.accounts ?? [account()],
    tokenHash: options.tokenHash ?? "derived-hash",
    now,
  });

describe("password reset eligibility", () => {
  it("accepts the single matching account with a password, sending to its stored address", () => {
    expect(check()).toEqual({
      eligible: true,
      reset: reset(),
      account: { userId: "user", email: "user@example.com", sessionVersion: "" },
    });
  });

  it("accepts a reset already bound to the same account and session version", () => {
    expect(
      check({
        reset: reset({ userId: "user", sessionVersion: "v1" }),
        accounts: [account({ sessionVersion: "v1" })],
      }),
    ).toEqual({
      eligible: true,
      reset: reset({ userId: "user", sessionVersion: "v1" }),
      account: { userId: "user", email: "user@example.com", sessionVersion: "v1" },
    });
  });

  it("never chooses between legacy accounts whose addresses differ only by case", () => {
    expect(
      check({ accounts: [account({ id: "one", email: "User@example.com" }), account({ id: "two" })] }),
    ).toEqual({ eligible: false, reason: "no_eligible_account" });
  });

  it.each([
    ["no account", []],
    ["a connected-only account", [account({ hashedPassword: null })]],
    ["an account without an address", [account({ email: null })]],
  ])("skips %s", (_, accounts) => {
    expect(check({ accounts })).toEqual({ eligible: false, reason: "no_eligible_account" });
  });

  it.each([
    ["a different account", { userId: "someone-else", sessionVersion: null }],
    ["a revoked session version", { userId: "user", sessionVersion: "old-version" }],
  ])("skips a reset bound to %s", (_, binding) => {
    expect(check({ reset: reset(binding) })).toEqual({ eligible: false, reason: "account_changed" });
  });

  it.each([
    ["missing", null, "reset_not_found"],
    ["replaced by a newer request", reset({ nonce: "newer" }), "reset_superseded"],
    ["used", reset({ usedAt: now }), "reset_used"],
    ["expired", reset({ expiresAt: now }), "reset_expired"],
  ] as const)("skips a %s reset", (_, record, reason) => {
    expect(check({ reset: record })).toEqual({ eligible: false, reason });
  });

  it("skips a reset whose stored token hash does not match the derived token", () => {
    expect(check({ tokenHash: "other-hash" })).toEqual({ eligible: false, reason: "token_mismatch" });
  });
});

describe("recovery emails", () => {
  it("links a password reset to the trusted origin with the token in the fragment", () => {
    const email = buildPasswordResetEmail({
      from: "BidLane <alerts@bidlane.net>",
      to: "user@example.com",
      origin: "https://bidlane.net",
      token: "secret-token",
    });
    expect(email).toMatchObject({
      from: "BidLane <alerts@bidlane.net>",
      to: ["user@example.com"],
      subject: "Reset your BidLane password",
    });
    const link = new URL(email.text.match(/https:\/\/\S+/)![0]);
    expect(link.href).toBe("https://bidlane.net/reset-password#token=secret-token");
    expect(email.html).toContain('href="https://bidlane.net/reset-password#token=secret-token"');
  });

  it("is identical when rebuilt from the same inputs", () => {
    const inputs = { from: "a@bidlane.net", to: "user@example.com", origin: "https://bidlane.net", token: "t" };
    expect(buildPasswordResetEmail(inputs)).toEqual(buildPasswordResetEmail(inputs));
  });

  it("sends a password-changed notice that carries no secrets", () => {
    const email = buildPasswordChangedEmail({ from: "a@bidlane.net", to: "user@example.com" });
    expect(email).toEqual({
      from: "a@bidlane.net",
      to: ["user@example.com"],
      subject: "Your BidLane password was changed",
      text: "Your BidLane password was changed and existing sessions were signed out. If you did not make this change, request a new password reset and contact support@bidlane.net immediately.",
      html: "<p>Your BidLane password was changed and existing sessions were signed out. If you did not make this change, request a new password reset and contact support@bidlane.net immediately.</p>",
    });
    expect(JSON.stringify(email)).not.toMatch(/token|reset-password|https?:/);
  });
});
