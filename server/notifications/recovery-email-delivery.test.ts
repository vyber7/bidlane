import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ claim: vi.fn(), jobs: vi.fn(), job: vi.fn(), update: vi.fn(), cleanup: vi.fn(), reset: vi.fn(), bind: vi.fn(), users: vi.fn() }));
vi.mock("@/server/platform/native-repositories", () => ({ getNativeRepositories: () => ({
  users: { passwordMatches: mocks.users },
  recoveryEmails: { candidates: mocks.jobs, find: mocks.job, claim: mocks.claim, finish: mocks.update, deleteCompletedBefore: mocks.cleanup },
  passwordResets: { find: mocks.reset, bind: mocks.bind, deleteBefore: mocks.cleanup },
}), withNativeTransaction: vi.fn() }));
vi.mock("@/server/platform/logger", () => ({ logger: { warn: vi.fn() } }));
import { sendRecoveryEmails } from "./recovery-email-delivery";
import { resetHash, resetToken } from "@/server/auth/password-reset";
import { EmailProviderError } from "@/server/email/email";
import { installFakeEmail, type FakeEmail } from "@/server/email/testing";
let email: FakeEmail;
const now = new Date("2026-11-03T12:00:00Z");
let record: Record<string, unknown>;
let job: Record<string, unknown>;
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(now);
  vi.stubEnv("NEXTAUTH_SECRET", "test-secret"); vi.stubEnv("NEXTAUTH_URL", "https://bidlane.net");
  email = installFakeEmail({ from: "BidLane <alerts@bidlane.net>" });
  record = { id: "reset-id", email: "User@example.com", nonce: "nonce", tokenHash: resetHash(resetToken("reset-id", "nonce")), expiresAt: new Date(now.getTime() + 1800000), userId: null, sessionVersion: null, usedAt: null };
  job = { id: "job", email: "User@example.com", resetId: "reset-id", nonce: "nonce", kind: "RESET", attempts: 1, createdAt: now };
  mocks.jobs.mockResolvedValue([{ id: "job" }]); mocks.reset.mockImplementation(async () => record);
  mocks.claim.mockImplementation(async (_id, _now, lockToken) => { job.lockToken = lockToken; return { count: 1 }; });
  mocks.update.mockResolvedValue({ count: 1 });
  mocks.job.mockImplementation(async () => ({ ...job })); mocks.bind.mockResolvedValue({ count: 1 });
  mocks.users.mockResolvedValue([{ id: "user", email: "user@example.com", hashedPassword: "hash", sessionVersion: null }]);
  mocks.cleanup.mockResolvedValue({ count: 0 });
});
afterEach(() => { email.uninstall(); vi.useRealTimers(); vi.unstubAllEnvs(); });
describe("durable recovery email delivery", () => {
  it("binds the reset to an eligible account and sends a trusted-origin fragment link", async () => {
    expect(await sendRecoveryEmails()).toMatchObject({ sent: 1, failed: 0 });
    expect(email.sent).toHaveLength(1);
    const [{ message: payload, idempotencyKey }] = email.sent;
    expect(payload).toMatchObject({ from: "BidLane <alerts@bidlane.net>", to: ["user@example.com"], subject: "Reset your BidLane password" });
    const url = new URL(payload.text.match(/https:\/\/\S+/)![0]);
    expect(url.origin).toBe("https://bidlane.net"); expect(url.pathname).toBe("/reset-password"); expect(url.search).toBe("");
    expect(new URLSearchParams(url.hash.slice(1)).get("token")).toBe(resetToken("reset-id", "nonce"));
    expect(mocks.bind).toHaveBeenCalledWith({ id: "reset-id", nonce: "nonce" }, now, { userId: "user", sessionVersion: "" });
    expect(idempotencyKey).toMatch(/^recovery\/job\/[a-f0-9]{64}$/);
    expect(mocks.update).toHaveBeenLastCalledWith("job", expect.any(String), { status: "SENT" });
  });
  it.each([{ users: [] }, { users: [{ id: "user", email: "user@example.com", hashedPassword: null }] }, { users: [{ id: "one" }, { id: "two" }] }])("silently skips unknown, OAuth-only, or ambiguous accounts", async ({ users }) => {
    mocks.users.mockResolvedValue(users);
    expect(await sendRecoveryEmails()).toMatchObject({ skipped: 1 }); expect(email.attempted).toHaveLength(0); expect(mocks.bind).not.toHaveBeenCalled();
  });
  it.each([{ usedAt: now }, { expiresAt: now }, { nonce: "old-generation" }, { userId: "user", sessionVersion: "old-version" }])("skips used, expired, replaced, or revoked resets", async (change) => {
    Object.assign(record, change); expect(await sendRecoveryEmails()).toMatchObject({ skipped: 1 }); expect(email.attempted).toHaveLength(0);
  });
  it("does not send if a resend or reset wins before binding", async () => {
    mocks.bind.mockResolvedValue({ count: 0 }); expect(await sendRecoveryEmails()).toMatchObject({ skipped: 1 }); expect(email.attempted).toHaveLength(0);
  });
  it("recovers an uncertain provider timeout with the same idempotency key", async () => {
    email.failNext(new EmailProviderError("network_error", true));
    expect(await sendRecoveryEmails()).toMatchObject({ retried: 1 });
    expect(mocks.update.mock.calls.at(-1)![2]).toMatchObject({ status: "PENDING", nextAttemptAt: new Date(now.getTime() + 30000) });
    expect(await sendRecoveryEmails()).toMatchObject({ sent: 1 });
    const [failed, retried] = email.attempted;
    expect(retried).toEqual(failed);
    expect(email.sent).toHaveLength(1);
  });
  it("caps attempts and stops permanent provider failures", async () => {
    job.attempts = 6;
    expect(await sendRecoveryEmails()).toMatchObject({ failed: 1 }); expect(email.attempted).toHaveLength(0);
    job.attempts = 1; email.failNext(new EmailProviderError("invalid_email", false));
    expect(await sendRecoveryEmails()).toMatchObject({ failed: 1 });
  });
  it("sends a password-change notice without recovery secrets or the new password", async () => {
    job.kind = "CHANGED";
    expect(await sendRecoveryEmails()).toMatchObject({ sent: 1 });
    const [{ message: payload }] = email.sent;
    expect(payload.subject).toBe("Your BidLane password was changed"); expect(payload.text).not.toContain("token=");
    expect(mocks.reset).not.toHaveBeenCalled();
  });
  it("does not send without an exclusive lease", async () => {
    mocks.claim.mockResolvedValue({ count: 0 }); expect(await sendRecoveryEmails()).toMatchObject({ checked: 0 }); expect(email.attempted).toHaveLength(0);
  });
  it("leaves queued emails untouched without configuration", async () => {
    email.setSender(null); await expect(sendRecoveryEmails()).rejects.toThrow(); expect(mocks.jobs).not.toHaveBeenCalled();
  });
});
