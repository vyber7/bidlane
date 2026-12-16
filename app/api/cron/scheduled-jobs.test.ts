import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ job: vi.fn() }));
vi.mock("@/server/listing/listing-completion", () => ({ queueCompletionReminders: mocks.job }));
vi.mock("@/server/auction/auction-schedule", () => ({ openScheduledAuctions: mocks.job }));
vi.mock("@/server/auction/ending-soon-reminders", () => ({ queueEndingSoonReminders: mocks.job }));
vi.mock("@/server/auction/auction-finalization", () => ({ finalizeExpiredAuctions: mocks.job }));
vi.mock("@/server/notifications/notification-email-delivery", () => ({ sendNotificationEmails: mocks.job }));
vi.mock("@/server/notifications/recovery-email-delivery", () => ({ sendRecoveryEmails: mocks.job }));
vi.mock("@/server/platform/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));

import { GET as completionReminders } from "./completion-reminders/route";
import { GET as scheduledStarts } from "./start-auctions/route";
import { GET as endingSoonReminders } from "./ending-soon-reminders/route";
import { GET as finalizeAuctions } from "./finalize-auctions/route";
import { GET as notificationEmails } from "./send-notification-emails/route";
import { GET as recoveryEmails } from "./send-recovery-emails/route";
import { installFakeEmail, type FakeEmail } from "@/server/email/testing";

const jobs = [
  ["completion reminders", completionReminders],
  ["scheduled starts", scheduledStarts],
  ["ending-soon reminders", endingSoonReminders],
  ["Finalization", finalizeAuctions],
  ["notification emails", notificationEmails],
  ["recovery emails", recoveryEmails],
] as const;

let email: FakeEmail;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CRON_SECRET", "job-secret");
  vi.stubEnv("NEXTAUTH_SECRET", "auth-test");
  vi.stubEnv("NEXTAUTH_URL", "https://bidlane.net");
  email = installFakeEmail();
  mocks.job.mockResolvedValue({ checked: 0, failed: 0, hasMore: false });
});
afterEach(() => {
  email.uninstall();
  vi.unstubAllEnvs();
});

const request = (authorization?: string) =>
  new Request("http://localhost/api/cron/job", { headers: authorization ? { authorization } : {} });

describe.each(jobs)("the %s scheduled job", (_, handler) => {
  it("runs with the scheduled-job secret", async () => {
    expect((await handler(request("Bearer job-secret"))).status).toBe(200);
    expect(mocks.job).toHaveBeenCalledOnce();
  });

  it.each([
    ["a missing secret", "job-secret", undefined],
    ["a wrong secret", "job-secret", "Bearer other"],
    ["an unconfigured secret", "", "Bearer "],
  ])("refuses %s with the shared scheduled-job response", async (_, secret, authorization) => {
    vi.stubEnv("CRON_SECRET", secret);
    const response = await handler(request(authorization));
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
    expect(mocks.job).not.toHaveBeenCalled();
  });
});
