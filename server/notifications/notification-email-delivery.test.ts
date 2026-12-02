import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auctionNow, makeListing } from "@/app/test/auction-fixtures";
import type { Notification } from "@/domain/types/database";

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), findUnique: vi.fn(), claim: vi.fn(), prepare: vi.fn(), finish: vi.fn(), attempts: vi.fn(), listing: vi.fn(), warn: vi.fn() }));
vi.mock("@/server/platform/native-repositories", () => ({ getNativeRepositories: () => ({ notificationEmails: { candidates: mocks.findMany, find: mocks.findUnique, claim: mocks.claim, prepare: mocks.prepare, finish: mocks.finish, attempts: mocks.attempts, listing: mocks.listing } }) }));
vi.mock("@/server/platform/logger", () => ({ logger: { warn: mocks.warn } }));
import { sendNotificationEmails } from "./notification-email-delivery";
import { buildOutbidEmail } from "@/domain/notifications/outbid-email";
import { EmailProviderError } from "@/server/email/email";
import { installFakeEmail, type FakeEmail } from "@/server/email/testing";

let email: FakeEmail;
let job: Notification & { user: { email: string | null; outbidEmailsEnabled: boolean; endingSoonEmailsEnabled?: boolean } };
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(auctionNow);
  email = installFakeEmail({ from: "alerts@example.com" });
  vi.stubEnv("NEXTAUTH_URL", "https://bidlane.example");
  job = { id: "abcdef0123456789abcdef02", userId: "buyer", eventKey: "outbid:bid-1", kind: "bid", title: "You’ve been outbid", message: "Outbid", href: `/listing/${makeListing().id}#bids`, actionLabel: "Bid again", tone: "warning", createdAt: auctionNow, readAt: null,
    emailListingId: makeListing().id, emailStatus: "PENDING", emailAttempts: 0, emailNextAttemptAt: auctionNow, emailLockedUntil: null, emailLockToken: null, emailFirstAttemptAt: null, emailPayload: null, emailSentAt: null, emailProviderId: null, emailLastError: null,
    user: { email: "buyer@example.com", outbidEmailsEnabled: true } };
  mocks.findMany.mockResolvedValue([{ id: job.id }]);
  mocks.findUnique.mockImplementation(async () => ({ ...job }));
  mocks.claim.mockImplementation(async (_id, now, token) => {
    Object.assign(job, { emailStatus: "SENDING", emailLockToken: token, emailLockedUntil: new Date(now.getTime() + 120000), emailAttempts: job.emailAttempts + 1 });
    return { count: 1 };
  });
  mocks.prepare.mockImplementation(async (_id, _token, payload, now) => {
    Object.assign(job, { emailPayload: payload, emailFirstAttemptAt: now }); return { count: 1 };
  });
  mocks.finish.mockImplementation(async (_id, _token, data) => {
    Object.assign(job, { ...data, emailLockToken: null, emailLockedUntil: null }); return { count: 1 };
  });
  mocks.attempts.mockImplementation(async () => job.emailAttempts);
  mocks.listing.mockResolvedValue(makeListing({ highestBidderId: "other" }));
});
afterEach(() => { email.uninstall(); vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("durable outbid email delivery", () => {
  it("claims a job, freezes its payload before HTTP, and records provider acceptance", async () => {
    let sentBeforePrepare: number | undefined;
    const prepare = mocks.prepare.getMockImplementation()!;
    mocks.prepare.mockImplementationOnce(async (...args) => { sentBeforePrepare = email.attempted.length; return prepare(...args); });
    await expect(sendNotificationEmails()).resolves.toMatchObject({ checked: 1, sent: 1, failed: 0 });
    expect(sentBeforePrepare).toBe(0);
    expect(mocks.claim).toHaveBeenCalledWith(job.id, auctionNow, expect.any(String));
    expect(email.sent).toEqual([{ message: job.emailPayload, idempotencyKey: `outbid/${job.id}`, id: "fake-email-1" }]);
    expect(email.sent[0].message).toMatchObject({ from: "alerts@example.com", to: ["buyer@example.com"] });
    expect(job).toMatchObject({ emailStatus: "SENT", emailAttempts: 1, emailProviderId: "fake-email-1", emailLockToken: null, emailSentAt: auctionNow });
  });

  it("does not send a job claimed by another worker", async () => {
    mocks.claim.mockResolvedValueOnce({ count: 0 });
    await expect(sendNotificationEmails()).resolves.toMatchObject({ checked: 0, sent: 0 });
    expect(email.attempted).toHaveLength(0);
  });

  it.each(["disabled", "no-email", "read", "leading", "ended", "closing"])("skips a %s alert before its first delivery", async (scenario) => {
    if (scenario === "disabled") job.user.outbidEmailsEnabled = false;
    if (scenario === "no-email") job.user.email = null;
    if (scenario === "read") job.readAt = auctionNow;
    if (scenario === "leading") mocks.listing.mockResolvedValue(makeListing({ highestBidderId: "buyer" }));
    if (scenario === "ended") mocks.listing.mockResolvedValue(makeListing({ status: "ENDED" }));
    if (scenario === "closing") mocks.listing.mockResolvedValue(makeListing({ auctionEndsAt: auctionNow }));
    await expect(sendNotificationEmails()).resolves.toMatchObject({ skipped: 1 });
    expect(email.attempted).toHaveLength(0); expect(job.emailStatus).toBe("SKIPPED");
  });

  it("sends a reminder to the leading bidder with its own content and idempotency key", async () => {
    job.kind = "auction";
    job.user.outbidEmailsEnabled = false;
    mocks.listing.mockResolvedValue(makeListing({ highestBidderId: "buyer" }));
    await expect(sendNotificationEmails()).resolves.toMatchObject({ sent: 1 });
    expect(email.sent).toEqual([expect.objectContaining({ idempotencyKey: `ending-soon/${job.id}`, message: expect.objectContaining({ subject: "Auction ending soon — 2020 Porsche 911" }) })]);
  });

  it.each(["disabled", "ended", "closing"])("skips %s reminders", async (scenario) => {
    job.kind = "auction";
    if (scenario === "disabled") job.user.endingSoonEmailsEnabled = false;
    if (scenario === "ended") mocks.listing.mockResolvedValue(makeListing({ status: "ENDED" }));
    if (scenario === "closing") mocks.listing.mockResolvedValue(makeListing({ auctionEndsAt: auctionNow }));
    await expect(sendNotificationEmails()).resolves.toMatchObject({ skipped: 1 });
    expect(email.attempted).toHaveLength(0);
  });

  it("leaves the reminder audience to its builder", async () => {
    job.kind = "auction";
    mocks.listing.mockResolvedValue(makeListing({ watchersIds: [], biddersIds: [] }));
    await expect(sendNotificationEmails()).resolves.toMatchObject({ sent: 1 });
  });

  it("chooses the policy by the Notification's kind, not its event key", async () => {
    job.eventKey = `ending-soon:${makeListing().id}`;
    await sendNotificationEmails();
    expect(email.sent[0].idempotencyKey).toBe(`outbid/${job.id}`);
  });

  it("skips a Notification whose kind has no email policy", async () => {
    job.kind = "comment";
    await expect(sendNotificationEmails()).resolves.toMatchObject({ skipped: 1 });
    expect(email.attempted).toHaveLength(0);
  });

  it.each(["bid", "auction"] as const)("rechecks %s relevance on retries without changing the frozen payload", async (kind) => {
    job.kind = kind;
    email.failNext(new EmailProviderError("network_error", true));
    await sendNotificationEmails();
    const payload = structuredClone(job.emailPayload);
    await sendNotificationEmails();
    expect(email.messages()).toEqual([payload]);
    mocks.listing.mockResolvedValue(makeListing({ status: "ENDED" }));
    await expect(sendNotificationEmails()).resolves.toMatchObject({ skipped: 1 });
    expect(email.attempted).toHaveLength(2);
  });

  it.each(["read", "leading"] as const)("sends an outbid retry even once the alert is %s", async (scenario) => {
    email.failNext(new EmailProviderError("network_error", true));
    await sendNotificationEmails();
    if (scenario === "read") job.readAt = auctionNow;
    else mocks.listing.mockResolvedValue(makeListing({ highestBidderId: "buyer" }));
    await expect(sendNotificationEmails()).resolves.toMatchObject({ sent: 1, skipped: 0 });
  });

  it("skips a reminder retry once the reminder is read", async () => {
    job.kind = "auction";
    email.failNext(new EmailProviderError("network_error", true));
    await sendNotificationEmails();
    job.readAt = auctionNow;
    await expect(sendNotificationEmails()).resolves.toMatchObject({ sent: 0, skipped: 1 });
  });

  it("backs off temporary errors without losing the immutable request", async () => {
    email.failNext(new EmailProviderError("network_error", true));
    await expect(sendNotificationEmails()).resolves.toMatchObject({ retried: 1 });
    expect(job).toMatchObject({ emailStatus: "PENDING", emailNextAttemptAt: new Date(auctionNow.getTime() + 60000), emailLastError: "network_error" });
    const firstPayload: unknown = structuredClone(job.emailPayload);
    email.setSender("changed@example.com");
    vi.stubEnv("NEXTAUTH_URL", "https://changed.example");
    await sendNotificationEmails();
    expect(email.sent.map(({ message, idempotencyKey }) => ({ message, idempotencyKey }))).toEqual([{ message: firstPayload, idempotencyKey: `outbid/${job.id}` }]);
  });

  it("recovers a crash after provider acceptance using the same payload and key", async () => {
    const original = mocks.finish.getMockImplementation()!;
    mocks.finish.mockImplementation(async (...args) => { if (args[2].emailStatus === "SENT") throw new Error("database offline"); return original(...args); });
    await expect(sendNotificationEmails()).resolves.toMatchObject({ failed: 1 });
    expect(job.emailStatus).toBe("SENDING"); expect(job.emailPayload).not.toBeNull();
    mocks.finish.mockImplementation(original);
    await sendNotificationEmails();
    const [first, second] = email.sent;
    expect({ message: second.message, idempotencyKey: second.idempotencyKey }).toEqual({ message: first.message, idempotencyKey: first.idempotencyKey });
    expect(job.emailStatus).toBe("SENT");
  });

  it("limits retries and stops permanent failures", async () => {
    email.failNext(new EmailProviderError("validation_error", false));
    await expect(sendNotificationEmails()).resolves.toMatchObject({ failed: 1, retried: 0 });
    expect(job.emailStatus).toBe("FAILED");
    job.emailAttempts = 7;
    email.failNext(new EmailProviderError("network_error", true));
    await expect(sendNotificationEmails()).resolves.toMatchObject({ failed: 1, retried: 0 });
    expect(job.emailAttempts).toBe(8);
  });

  it("honors rate-limit delays and stops claiming more jobs in that batch", async () => {
    mocks.findMany.mockResolvedValue([{ id: job.id }, { id: "another-job" }]);
    email.failNext(new EmailProviderError("rate_limit_exceeded", true, 120000, true));
    await expect(sendNotificationEmails()).resolves.toMatchObject({ checked: 1, retried: 1, hasMore: true });
    expect(job.emailNextAttemptAt).toEqual(new Date(auctionNow.getTime() + 120000));
    expect(email.attempted).toHaveLength(1);
  });

  it("stops claiming once the batch has used its time budget", async () => {
    mocks.findMany.mockResolvedValue([{ id: job.id }, { id: "another-job" }]);
    email.onSend(() => { vi.advanceTimersByTime(40000); });
    await expect(sendNotificationEmails()).resolves.toMatchObject({ checked: 1, sent: 1, hasMore: true });
    expect(mocks.claim).toHaveBeenCalledTimes(1);
  });

  it("does not resend after the provider's deduplication window", async () => {
    job.emailFirstAttemptAt = new Date(auctionNow.getTime() - 23 * 3600000);
    job.emailPayload = buildOutbidEmail({ from: "alerts@example.com", to: "buyer@example.com", vehicle: "Car", listingId: "car", origin: "https://bidlane.example" });
    await expect(sendNotificationEmails()).resolves.toMatchObject({ failed: 1 });
    expect(email.attempted).toHaveLength(0); expect(job.emailLastError).toBe("idempotency_window_expired");
  });

  it("does not claim records while configuration is missing", async () => {
    email.setSender(null);
    await expect(sendNotificationEmails()).rejects.toThrow("not configured");
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it("does not send after losing its lease while preparing the payload", async () => {
    mocks.prepare.mockResolvedValueOnce({ count: 0 });
    await sendNotificationEmails();
    expect(email.attempted).toHaveLength(0);
  });

  it("stops a recovery attempt after the claim limit or a recipient change", async () => {
    job.emailAttempts = 8;
    await expect(sendNotificationEmails()).resolves.toMatchObject({ failed: 1 });
    expect(email.attempted).toHaveLength(0);
    job.emailAttempts = 1;
    job.emailPayload = buildOutbidEmail({ from: "alerts@example.com", to: "old@example.com", vehicle: "Car", listingId: "car", origin: "https://bidlane.example" });
    await expect(sendNotificationEmails()).resolves.toMatchObject({ skipped: 1 });
    expect(job.emailLastError).toBe("recipient_changed");
    expect(email.attempted).toHaveLength(0);
  });
});
