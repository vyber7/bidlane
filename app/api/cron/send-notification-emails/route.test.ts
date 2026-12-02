import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/server/notifications/notification-email-delivery", () => ({ sendNotificationEmails: mocks.send }));
vi.mock("@/server/platform/logger", () => ({ logger: { warn: vi.fn() } }));
import { GET } from "./route";
import { installFakeEmail, type FakeEmail } from "@/server/email/testing";
let email: FakeEmail;
const request = (secret = "cron-test") => new Request("http://localhost/api/cron/send-notification-emails", { headers: { authorization: `Bearer ${secret}` } });
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("CRON_SECRET", "cron-test"); vi.stubEnv("NEXTAUTH_URL", "https://bidlane.net"); email = installFakeEmail(); mocks.send.mockResolvedValue({ checked: 1, sent: 1, skipped: 0, retried: 0, failed: 0, hasMore: false }); });
afterEach(() => { email.uninstall(); vi.unstubAllEnvs(); });
describe("email cron", () => {
  it("rejects missing or incorrect scheduler credentials before processing", async () => {
    expect((await GET(request("wrong"))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(request())).status).toBe(401);
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("returns 503 and leaves jobs untouched when email is not configured", async () => {
    email.setSender(null);
    expect((await GET(request())).status).toBe(503);
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("processes an authorized batch and reports its counts", async () => {
    const response = await GET(request());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ checked: 1, sent: 1, failed: 0 });
  });
  it("reports partial and unexpected failures without exposing provider details", async () => {
    mocks.send.mockResolvedValueOnce({ checked: 1, sent: 0, skipped: 0, retried: 0, failed: 1, hasMore: false });
    expect((await GET(request())).status).toBe(500);
    mocks.send.mockRejectedValueOnce(new Error("secret buyer@example.com"));
    const response = await GET(request());
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("buyer@example.com");
  });
});
