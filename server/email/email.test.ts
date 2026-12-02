import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEmailConfiguration, sendEmail } from "./email";
import { installFakeEmail, type FakeEmail } from "./testing";

let email: FakeEmail;
beforeEach(() => {
  email = installFakeEmail({ from: "alerts@example.com" });
  vi.stubEnv("NEXTAUTH_URL", "https://bidlane.example/path");
});
afterEach(() => {
  email.uninstall();
  vi.unstubAllEnvs();
});

describe("email port", () => {
  it("is configured only with the adapter's sender and a safe link origin", () => {
    expect(getEmailConfiguration()).toEqual({ from: "alerts@example.com", origin: "https://bidlane.example" });
    vi.stubEnv("NEXTAUTH_URL", "javascript:alert(1)");
    expect(getEmailConfiguration()).toBeNull();
    vi.stubEnv("NEXTAUTH_URL", "https://user:pass@bidlane.example");
    expect(getEmailConfiguration()).toBeNull();
    vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000");
    expect(getEmailConfiguration()?.origin).toBe("http://localhost:3000");
    email.setSender(null);
    expect(getEmailConfiguration()).toBeNull();
  });

  it("sends through the installed adapter with the caller's idempotency key", async () => {
    const message = { from: "alerts@example.com", to: ["buyer@example.com"], subject: "Hi", text: "Hello" };
    await expect(sendEmail(message, "outbid/n1")).resolves.toBe("fake-email-1");
    expect(email.sent).toEqual([{ message, idempotencyKey: "outbid/n1", id: "fake-email-1" }]);
  });

  it("passes provider failures to the caller", async () => {
    const failure = new Error("provider down");
    email.failNext(failure);
    await expect(sendEmail({ from: "a@example.com", to: ["b@example.com"], subject: "s", text: "t" })).rejects.toBe(failure);
    expect(email.sent).toEqual([]);
    expect(email.attempted).toHaveLength(1);
  });
});
