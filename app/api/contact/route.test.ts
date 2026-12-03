import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ quota: vi.fn(), warn: vi.fn() }));
vi.mock("@/server/quotas/quota-admission", async (importOriginal) => ({ ...await importOriginal<typeof import("@/server/quotas/quota-admission")>(), admitQuota: mocks.quota }));
vi.mock("@/server/platform/logger", () => ({ logger: { warn: mocks.warn } }));
import { POST } from "./route";
import { contactQuota } from "@/server/quotas/contact-quota";
import { EmailProviderError } from "@/server/email/email";
import { installFakeEmail, type FakeEmail } from "@/server/email/testing";
let email: FakeEmail;

const input = {
  name: " Alex Morgan ", email: " alex@example.com ", topic: "Buying or bidding",
  message: " Can I inspect the car? ", website: "", submissionId: "a9c84f25-58ef-42eb-8f52-237dca9872aa",
};
const request = (body: unknown = input) => new Request("http://localhost/api/contact", {
  method: "POST", body: JSON.stringify(body),
});
beforeEach(() => {
  vi.clearAllMocks();
  email = installFakeEmail({ from: "BidLane <alerts@bidlane.net>" });
  mocks.quota.mockResolvedValue({ admitted: true });
});
afterEach(() => email.uninstall());

describe("contact endpoint", () => {
  it("sends only to support using the verified sender and visitor reply address", async () => {
    expect((await POST(request())).status).toBe(200);
    expect(email.messages()).toEqual([{
      from: "BidLane <alerts@bidlane.net>", to: ["support@bidlane.net"],
      reply_to: "alex@example.com", subject: "[BidLane support] Buying or bidding — Alex Morgan",
      text: "Name: Alex Morgan\nEmail: alex@example.com\nTopic: Buying or bidding\n\nCan I inspect the car?",
    }]);
    expect(mocks.quota).toHaveBeenCalledWith(contactQuota, "alex@example.com");
  });
  it("keeps retry keys stable but changes them when the message changes", async () => {
    await POST(request()); await POST(request());
    await POST(request({ ...input, message: "Another question" }));
    const keys = email.sent.map((item) => item.idempotencyKey);
    expect(keys[0]).toMatch(/^contact\/a9c84f25-58ef-42eb-8f52-237dca9872aa\/[a-f0-9]{64}$/);
    expect(keys[0]).toBe(keys[1]); expect(keys[2]).not.toBe(keys[0]);
  });
  it.each([null, [], { ...input, email: "bad" }, { ...input, name: "x\nBcc: bad" },
    { ...input, message: " " }, { ...input, message: "x".repeat(5001) },
    { ...input, topic: "Unknown" }, { ...input, submissionId: "bad" },
  ])("rejects invalid input without sending: %j", async (body) => {
    expect((await POST(request(body))).status).toBe(400);
    expect(email.attempted).toHaveLength(0); expect(mocks.quota).not.toHaveBeenCalled();
  });
  it("rejects malformed JSON", async () => {
    expect((await POST(new Request("http://localhost/api/contact", { method: "POST", body: "{" }))).status).toBe(400);
  });
  it("silently drops spam-trap submissions", async () => {
    expect((await POST(request({ ...input, website: "https://spam.example" }))).status).toBe(200);
    expect(email.attempted).toHaveLength(0); expect(mocks.quota).not.toHaveBeenCalled();
  });
  it("returns a retry interval when rate limited", async () => {
    mocks.quota.mockResolvedValue({ admitted: false, retryAfter: 120 });
    const response = await POST(request());
    expect(response.status).toBe(429); expect(response.headers.get("Retry-After")).toBe("120");
    expect(email.attempted).toHaveLength(0);
  });
  it("fails closed if the quota database is unavailable", async () => {
    mocks.quota.mockRejectedValue(new Error("Database unavailable"));
    expect((await POST(request())).status).toBe(500);
    expect(email.attempted).toHaveLength(0);
  });
  it("handles a missing email configuration", async () => {
    email.setSender(null);
    expect((await POST(request())).status).toBe(503);
    expect(email.attempted).toHaveLength(0);
  });
  it("does not expose provider errors or report success on rejection", async () => {
    email.failNext(new EmailProviderError("validation_error", false));
    const response = await POST(request());
    expect(response.status).toBe(502); expect(await response.text()).not.toContain("validation_error");
    expect(mocks.warn).toHaveBeenCalledWith("contact.email_rejected", { code: "validation_error" });
  });
  it("handles a timeout and a malformed success response", async () => {
    email.failNext(new EmailProviderError("network_error", true));
    expect((await POST(request())).status).toBe(500);
    email.failNext(new EmailProviderError("invalid_provider_response", true));
    expect((await POST(request())).status).toBe(502);
  });
});
