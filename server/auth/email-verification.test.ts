import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MongoServerError } from "mongodb";
const mocks = vi.hoisted(() => ({ findUnique: vi.fn(), findByTokenHash: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn(), contention: vi.fn() }));
vi.mock("@/server/platform/native-repositories", () => ({
  getNativeRepositories: () => ({ emailVerifications: { find: mocks.findUnique } }),
  withNativeTransaction: async (fn: (tx: unknown) => unknown) => { if (mocks.contention()) throw new TransactionRetryLimitError(); return fn({ emailVerifications: { find: mocks.findUnique, findByTokenHash: mocks.findByTokenHash, replace: mocks.upsert, claim: mocks.deleteMany, verifyUser: mocks.updateMany } }); },
}));
import { requestEmailVerification, confirmEmailVerification, verificationHash } from "./email-verification";
import { TransactionRetryLimitError } from "@/prisma/native/transaction-errors";
import { EmailProviderError } from "@/server/email/email";
import { installFakeEmail, type FakeEmail } from "@/server/email/testing";
let email: FakeEmail;
const user = { id: "seller", email: "seller@example.com", emailVerified: null };
const now = new Date("2026-11-03T12:00:00Z");
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(now);
  vi.stubEnv("NEXTAUTH_URL", "https://bidlane.net");
  email = installFakeEmail({ from: "BidLane <alerts@bidlane.net>" });
  mocks.findUnique.mockResolvedValue(null); mocks.findByTokenHash.mockResolvedValue(null); mocks.upsert.mockResolvedValue({});
  mocks.deleteMany.mockResolvedValue({ count: 1 }); mocks.updateMany.mockResolvedValue({ count: 1 });
});
afterEach(() => { email.uninstall(); vi.useRealTimers(); vi.unstubAllEnvs(); });
function record() { return { id: user.id, email: user.email, tokenHash: verificationHash("a".repeat(64)), requestedAt: now, expiresAt: new Date(now.getTime() + 1800000) }; }

describe("email verification", () => {
  it("reports transaction contention as busy without sending", async () => {
    mocks.contention.mockReturnValueOnce(true).mockReturnValueOnce(true);
    await expect(requestEmailVerification(user)).resolves.toEqual({ ok: false, reason: "busy" });
    await expect(confirmEmailVerification("a".repeat(64))).resolves.toEqual({ ok: false, reason: "busy" });
    expect(email.attempted).toHaveLength(0);
  });
  it("emails only the signed-in address and stores only an expiring token hash", async () => {
    await expect(requestEmailVerification(user)).resolves.toEqual({ ok: true, status: "sent" });
    expect(email.sent).toHaveLength(1);
    const [{ message: payload, idempotencyKey }] = email.sent;
    expect(idempotencyKey).toBeUndefined();
    expect(Object.keys(payload)).toEqual(["from", "to", "subject", "text"]);
    expect(payload).toMatchObject({ from: "BidLane <alerts@bidlane.net>", to: [user.email], subject: "Verify your BidLane email" });
    const link = new URL(payload.text.match(/https:\/\/\S+/)![0]);
    expect(link.origin).toBe("https://bidlane.net"); expect(link.pathname).toBe("/verify-email"); expect(link.search).toBe("");
    const token = new URLSearchParams(link.hash.slice(1)).get("token")!;
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    const stored = mocks.upsert.mock.calls[0][0];
    expect(stored.tokenHash).toBe(verificationHash(token)); expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored.expiresAt).toEqual(new Date(now.getTime() + 1800000));
  });
  it("rotates old links on a resend", async () => {
    mocks.findUnique.mockResolvedValue({ ...record(), requestedAt: new Date(now.getTime() - 60001) });
    await requestEmailVerification(user); await requestEmailVerification(user);
    expect(mocks.upsert.mock.calls[0][0].tokenHash).not.toBe(mocks.upsert.mock.calls[1][0].tokenHash);
  });
  it("throttles resends before contacting the mail provider", async () => {
    mocks.findUnique.mockResolvedValue(record());
    await expect(requestEmailVerification(user)).resolves.toEqual({ ok: false, reason: "cooldown" });
    expect(email.attempted).toHaveLength(0);
  });
  it("reports cooldown when a concurrent first request wins the primary-key race", async () => {
    mocks.findUnique.mockResolvedValueOnce(null).mockResolvedValue(record());
    mocks.upsert.mockRejectedValueOnce(new MongoServerError({ code: 11000, message: "Concurrent insert" }));
    await expect(requestEmailVerification(user)).resolves.toEqual({ ok: false, reason: "cooldown" });
    expect(email.attempted).toHaveLength(0);
  });
  it("does not turn an unrelated uniqueness failure into a cooldown", async () => {
    const error = new MongoServerError({ code: 11000, message: "Different unique key" });
    mocks.upsert.mockRejectedValueOnce(error);
    await expect(requestEmailVerification(user)).rejects.toBe(error);
    expect(email.attempted).toHaveLength(0);
  });
  it("does not send for an already verified account", async () => {
    expect(await requestEmailVerification({ ...user, emailVerified: now })).toEqual({ ok: true, status: "verified" });
    expect(email.attempted).toHaveLength(0);
  });
  it("fails when mail configuration is unavailable", async () => {
    email.setSender(null);
    await expect(requestEmailVerification(user)).resolves.toEqual({ ok: false, reason: "unavailable" });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it("reports a provider rejection without exposing its body", async () => {
    email.failNext(new EmailProviderError("http_403", true, 0, true));
    const refusal = requestEmailVerification(user);
    await expect(refusal).resolves.toEqual({ ok: false, reason: "send-failed" });
  });
  it("leaves a network failure to the route's unexpected-failure response", async () => {
    const failure = new EmailProviderError("network_error", true);
    email.failNext(failure);
    await expect(requestEmailVerification(user)).rejects.toBe(failure);
  });
  it("claims the exact nonexpired token before verifying the matching user and email", async () => {
    const saved = record(); mocks.findByTokenHash.mockResolvedValue(saved);
    await expect(confirmEmailVerification("a".repeat(64))).resolves.toEqual({ ok: true });
    expect(mocks.deleteMany).toHaveBeenCalledWith(saved, now);
    expect(mocks.updateMany).toHaveBeenCalledWith(saved, now);
  });
  it.each([null, { ...record(), expiresAt: now }])("rejects missing or expired tokens", async (saved) => {
    mocks.findByTokenHash.mockResolvedValue(saved);
    await expect(confirmEmailVerification("a".repeat(64))).resolves.toEqual({ ok: false, reason: "invalid-link" });
    expect(mocks.updateMany).not.toHaveBeenCalled(); expect(mocks.deleteMany).not.toHaveBeenCalled();
  });
  it("does not verify on a concurrent token claim or replay", async () => {
    mocks.findByTokenHash.mockResolvedValue(record()); mocks.deleteMany.mockResolvedValue({ count: 0 });
    await expect(confirmEmailVerification("a".repeat(64))).resolves.toEqual({ ok: false, reason: "already-used" });
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });
  it("rejects a changed or deleted account", async () => {
    mocks.findByTokenHash.mockResolvedValue(record()); mocks.updateMany.mockResolvedValue({ count: 0 });
    await expect(confirmEmailVerification("a".repeat(64))).resolves.toEqual({ ok: false, reason: "account-changed" });
  });
});
