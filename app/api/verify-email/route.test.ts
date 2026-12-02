import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), request: vi.fn(), confirm: vi.fn(), logWarn: vi.fn() }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/auth/email-verification", () => ({ requestEmailVerification: mocks.request, confirmEmailVerification: mocks.confirm }));
vi.mock("@/server/platform/logger", () => ({ logger: { warn: mocks.logWarn } }));
import { POST as postRequest } from "../account/verify-email/route";
import { POST as confirm } from "./route";
beforeEach(() => { vi.clearAllMocks(); mocks.request.mockResolvedValue({ ok: true, status: "sent" }); mocks.confirm.mockResolvedValue({ ok: true }); });
const requestVerification = () => postRequest(new Request("http://localhost/api/account/verify-email", { method: "POST" }));
const confirmToken = () => confirm(new Request("http://localhost/api/verify-email", { method: "POST", body: JSON.stringify({ token: "a".repeat(64) }) }));
describe("verification routes", () => {
  it("requires a session before sending", async () => {
    mocks.user.mockResolvedValue(null);
    const response = await requestVerification();
    expect(response.status).toBe(401); await expect(response.json()).resolves.toEqual({ error: "Please sign in to continue." }); expect(mocks.request).not.toHaveBeenCalled();
  });
  it("sends to the authenticated user, never a supplied recipient", async () => {
    const user = { id: "user", email: "a@example.com" }; mocks.user.mockResolvedValue(user);
    const response = await requestVerification();
    expect(response.status).toBe(200); await expect(response.json()).resolves.toEqual({ sent: true }); expect(mocks.request).toHaveBeenCalledWith(user);
  });
  it("reports an already verified account", async () => {
    mocks.user.mockResolvedValue({ id: "user" }); mocks.request.mockResolvedValueOnce({ ok: true, status: "verified" });
    await expect((await requestVerification()).json()).resolves.toEqual({ verified: true });
  });
  it.each([
    ["unavailable", 503, "Verification email is unavailable. Please try again later."],
    ["busy", 503, "We couldn’t send your verification email. Please try again in a minute."],
    ["cooldown", 429, "Please wait one minute before requesting another verification email."],
    ["send-failed", 502, "We couldn’t send your verification email. Wait one minute and try again."],
  ])("answers a %s request refusal with %i", async (reason, status, error) => {
    mocks.user.mockResolvedValue({ id: "user" }); mocks.request.mockResolvedValueOnce({ ok: false, reason });
    const response = await requestVerification();
    expect(response.status).toBe(status); await expect(response.json()).resolves.toEqual({ error });
  });
  it.each([
    ["invalid-link", "This verification link is invalid or expired. Request a new one from your profile."],
    ["already-used", "This verification link has already been used."],
    ["account-changed", "This verification link no longer matches your account."],
  ])("answers a %s confirmation refusal with 400", async (reason, error) => {
    mocks.confirm.mockResolvedValueOnce({ ok: false, reason });
    const response = await confirmToken();
    expect(response.status).toBe(400); await expect(response.json()).resolves.toEqual({ error });
  });
  it("answers a busy confirmation with 503", async () => {
    mocks.confirm.mockResolvedValueOnce({ ok: false, reason: "busy" });
    const response = await confirmToken();
    expect(response.status).toBe(503); await expect(response.json()).resolves.toEqual({ error: "We couldn’t verify your email. Please try again." });
  });
  it.each(["{", "null", JSON.stringify({ token: "short" })])("rejects invalid tokens: %s", async (body) => {
    expect((await confirm(new Request("http://localhost/api/verify-email", { method: "POST", body }))).status).toBe(400);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
  it("accepts possession of a valid token without requiring a logged-in session", async () => {
    expect((await confirm(new Request("http://localhost/api/verify-email", { method: "POST", body: JSON.stringify({ token: "a".repeat(64) }) }))).status).toBe(200);
    expect(mocks.confirm).toHaveBeenCalledWith("a".repeat(64));
  });
  it("does not expose database or provider details", async () => {
    mocks.confirm.mockRejectedValueOnce(new Error("secret database value"));
    const response = await confirm(new Request("http://localhost/api/verify-email", { method: "POST", body: JSON.stringify({ token: "a".repeat(64) }) }));
    expect(response.status).toBe(500); expect(await response.text()).not.toContain("secret database");
    expect(mocks.logWarn).toHaveBeenCalledExactlyOnceWith("email_verification.confirm_failed", { errorType: "Error" });
  });
});
