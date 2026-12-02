import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/server/notifications/recovery-email-delivery", () => ({ sendRecoveryEmails: mocks.send }));
vi.mock("@/server/platform/logger", () => ({ logger: { warn: vi.fn() } }));
import { GET } from "./route";
import { installFakeEmail, type FakeEmail } from "@/server/email/testing";
let email: FakeEmail;
const request = (secret = "cron-test") => new Request("http://localhost/api/cron/send-recovery-emails", { headers: { authorization: `Bearer ${secret}` } });
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("CRON_SECRET", "cron-test"); vi.stubEnv("NEXTAUTH_SECRET", "auth-test"); vi.stubEnv("NEXTAUTH_URL", "https://bidlane.net"); email = installFakeEmail(); mocks.send.mockResolvedValue({ checked: 1, sent: 1, failed: 0 }); });
afterEach(() => { email.uninstall(); vi.unstubAllEnvs(); });
describe("recovery email cron", () => {
  it("rejects unauthorized schedulers", async () => { expect((await GET(request("bad"))).status).toBe(401); vi.stubEnv("CRON_SECRET", ""); expect((await GET(request())).status).toBe(401); expect(mocks.send).not.toHaveBeenCalled(); });
  it("requires mail configuration and the token derivation secret", async () => { email.setSender(null); expect((await GET(request())).status).toBe(503); email.setSender("alerts@bidlane.net"); vi.stubEnv("NEXTAUTH_SECRET", ""); expect((await GET(request())).status).toBe(503); expect(mocks.send).not.toHaveBeenCalled(); });
  it("delivers an authorized batch", async () => { expect((await GET(request())).status).toBe(200); expect(mocks.send).toHaveBeenCalled(); });
  it("reports failures without leaking provider data", async () => { mocks.send.mockRejectedValueOnce(new Error("private token")); const response = await GET(request()); expect(response.status).toBe(500); expect(await response.text()).not.toContain("private token"); });
});
