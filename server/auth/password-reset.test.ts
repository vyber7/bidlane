import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ quota: vi.fn(), replace: vi.fn(), enqueue: vi.fn(), findReset: vi.fn(), claim: vi.fn(), findUser: vi.fn(), updateUser: vi.fn(), hash: vi.fn(), transaction: vi.fn() }));
vi.mock("@/server/platform/native-repositories", () => ({
  getNativeRepositories: () => ({ passwordResets: { findByTokenHash: mocks.findReset } }),
  withNativeTransaction: mocks.transaction,
}));
vi.mock("@/server/quotas/quota-admission", () => ({ admitQuota: mocks.quota }));
vi.mock("bcrypt", () => ({ default: { hash: mocks.hash } }));
import { passwordResetQuota } from "@/server/quotas/password-reset-quota";
import { requestPasswordReset, resetPassword, resetHash, resetToken } from "./password-reset";
import { TransactionRetryLimitError } from "@/prisma/native/transaction-errors";
import { installFakeEmail, type FakeEmail } from "@/server/email/testing";
let email: FakeEmail;
const now = new Date("2026-11-03T12:00:00Z");
const token = "a".repeat(64);
const record = { id: "reset-id", email: "User@example.com", userId: "user", nonce: "nonce", tokenHash: resetHash(token), usedAt: null, expiresAt: new Date(now.getTime() + 1800000), sessionVersion: "" };
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(now);
  vi.stubEnv("NEXTAUTH_SECRET", "test-secret"); vi.stubEnv("NEXTAUTH_URL", "https://bidlane.net");
  email = installFakeEmail({ from: "BidLane <alerts@bidlane.net>" });
  mocks.quota.mockResolvedValue({ admitted: true });
  mocks.transaction.mockImplementation(async (fn) => fn({ passwordResets: { replace: mocks.replace, claim: mocks.claim }, recoveryEmails: { enqueue: mocks.enqueue }, recoveryUsers: { find: mocks.findUser, updatePassword: mocks.updateUser } }));
  mocks.findReset.mockResolvedValue(record); mocks.claim.mockResolvedValue({ count: 1 });
  mocks.findUser.mockResolvedValue({ id: "user", email: "user@example.com", hashedPassword: "old-hash", sessionVersion: null });
  mocks.updateUser.mockResolvedValue({ count: 1 }); mocks.hash.mockResolvedValue("new-hash");
});
afterEach(() => { email.uninstall(); vi.useRealTimers(); vi.unstubAllEnvs(); });
describe("request password reset", () => {
  it("charges the normalized address against the password reset quota", async () => {
    await requestPasswordReset(" User@EXAMPLE.com ");
    expect(mocks.quota).toHaveBeenCalledWith(passwordResetQuota, "user@example.com", now.getTime());
  });
  it("answers a throttled request exactly like an accepted one, without queueing work", async () => {
    const accepted = await requestPasswordReset("user@example.com");
    vi.clearAllMocks();
    mocks.quota.mockResolvedValue({ admitted: false, retryAfter: 60 });
    await expect(requestPasswordReset("user@example.com")).resolves.toEqual(accepted);
    expect(mocks.transaction).not.toHaveBeenCalled(); expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("fails without queueing work when the quota store fails", async () => {
    mocks.quota.mockRejectedValue(new Error("down"));
    await expect(requestPasswordReset("user@example.com")).rejects.toThrow("down");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it.each(["User@example.com", "unknown@example.com"])("queues identical work for %s without looking up accounts or sending mail", async (email) => {
    await requestPasswordReset(email);
    expect(mocks.findUser).not.toHaveBeenCalled(); expect(mocks.hash).not.toHaveBeenCalled();
    const saved = mocks.replace.mock.calls[0][0];
    expect(saved.id).toBe(resetHash(email.toLowerCase())); expect(saved.expiresAt).toEqual(new Date(now.getTime() + 1800000));
    const derived = resetToken(saved.id, saved.nonce);
    expect(saved.tokenHash).toBe(resetHash(derived)); expect(JSON.stringify(saved)).not.toContain(derived);
    expect(mocks.enqueue).toHaveBeenCalledWith(expect.objectContaining({ email: email.toLowerCase(), resetId: saved.id, nonce: saved.nonce, kind: "RESET" }));
    expect(saved.userId).toBeNull(); expect(saved.usedAt).toBeNull();
  });
  it("rotates the token and queues a new generation on resend", async () => {
    await requestPasswordReset("user@example.com"); await requestPasswordReset("USER@example.com");
    const first = mocks.replace.mock.calls[0][0], second = mocks.replace.mock.calls[1][0];
    expect(first.id).toEqual(second.id); expect(first.tokenHash).not.toBe(second.tokenHash);
  });
  it("fails consistently without mail configuration", async () => {
    email.setSender(null);
    await expect(requestPasswordReset("user@example.com")).resolves.toEqual({ ok: false, reason: "unavailable" });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
describe("transaction contention", () => {
  it("is reported as busy", async () => {
    mocks.transaction.mockRejectedValue(new TransactionRetryLimitError());
    await expect(requestPasswordReset("user@example.com")).resolves.toEqual({ ok: false, reason: "busy" });
    await expect(resetPassword(token, "a long password")).resolves.toEqual({ ok: false, reason: "busy" });
  });
});
describe("consume a reset link", () => {
  it("claims an unused nonexpired token, changes only the bound credentials, revokes sessions, and queues a notice atomically", async () => {
    await expect(resetPassword(token, "a long password")).resolves.toEqual({ ok: true });
    expect(mocks.hash).toHaveBeenCalledWith("a long password", 12);
    expect(mocks.claim).toHaveBeenCalledWith({ id: record.id, tokenHash: record.tokenHash, nonce: record.nonce }, now);
    expect(mocks.updateUser).toHaveBeenCalledWith({ id: "user", email: "user@example.com", hashedPassword: "old-hash" }, { hashedPassword: "new-hash", sessionVersion: expect.stringMatching(/^[a-f0-9]{64}$/) }, now);
    expect(mocks.enqueue).toHaveBeenCalledWith(expect.objectContaining({ email: "user@example.com", kind: "CHANGED" }));
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });
  it.each([null, { ...record, usedAt: now }, { ...record, expiresAt: now }, { ...record, userId: null }])("rejects unusable links before hashing", async (value) => {
    mocks.findReset.mockResolvedValue(value);
    await expect(resetPassword(token, "a long password")).resolves.toEqual({ ok: false, reason: "invalid-link" });
    expect(mocks.hash).not.toHaveBeenCalled(); expect(mocks.updateUser).not.toHaveBeenCalled();
  });
  it("rejects replay or a replaced token at the atomic claim", async () => {
    mocks.claim.mockResolvedValue({ count: 0 });
    await expect(resetPassword(token, "a long password")).resolves.toEqual({ ok: false, reason: "invalid-link" });
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });
  it.each([null, { id: "user", email: "other@example.com", hashedPassword: "old-hash" }, { id: "user", email: "user@example.com", hashedPassword: null }, { id: "user", email: "user@example.com", hashedPassword: "old-hash", sessionVersion: "changed" }])("rejects changed, deleted, or connected-only accounts", async (user) => {
    mocks.findUser.mockResolvedValue(user);
    await expect(resetPassword(token, "a long password")).resolves.toEqual({ ok: false, reason: "invalid-link" });
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });
  it("guards against a concurrent password change and never queues a false notice", async () => {
    mocks.updateUser.mockResolvedValue({ count: 0 });
    await expect(resetPassword(token, "a long password")).resolves.toEqual({ ok: false, reason: "invalid-link" }); expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});
