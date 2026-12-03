import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ admit: vi.fn() }));
vi.mock("./quota-admission", async (importOriginal) => ({ ...await importOriginal<typeof import("./quota-admission")>(), admitQuota: mocks.admit }));
import { abuseQuotas, checkAbuseLimit } from "./abuse-limits";

const now = Date.UTC(2026, 10, 5);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.admit.mockResolvedValue({ admitted: true });
});

describe("abuse limits", () => {
  it("admits the action under its own quota", async () => {
    await expect(checkAbuseLimit("bid", "user", now)).resolves.toEqual({ ok: true });
    expect(mocks.admit).toHaveBeenCalledWith(abuseQuotas.bid, "user", now);
  });
  it("refuses as rate limited until the quota admits again", async () => {
    mocks.admit.mockResolvedValue({ admitted: false, retryAfter: 42 });
    await expect(checkAbuseLimit("login", "user", now)).resolves.toEqual({ ok: false, reason: "rate-limited", retryAfter: 42 });
  });
  it("refuses as unavailable when the quota store fails", async () => {
    mocks.admit.mockRejectedValue(new Error("private DB error"));
    await expect(checkAbuseLimit("comment", "user", now)).resolves.toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("abuse quota identity", () => {
  it("hashes case and space variants of a subject to one identity without storing it", () => {
    vi.stubEnv("NEXTAUTH_SECRET", "quota-test-secret");
    const identity = abuseQuotas.login.subjectIdentity(" Driver@EXAMPLE.com ");
    expect(identity).toBe(abuseQuotas.login.subjectIdentity("driver@example.com"));
    expect(identity).toMatch(/^[a-f0-9]{64}$/);
    expect(identity).not.toBe(abuseQuotas.registration.subjectIdentity("driver@example.com"));
    vi.unstubAllEnvs();
  });
  it("cannot hash a subject without the quota key, which admission reports as an outage", () => {
    vi.stubEnv("NEXTAUTH_SECRET", "");
    expect(() => abuseQuotas.bid.subjectIdentity("user")).toThrow();
    vi.unstubAllEnvs();
  });
});
