import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ request: vi.fn(), reset: vi.fn(), logWarn: vi.fn() }));
vi.mock("@/server/auth/password-reset", () => ({ requestPasswordReset: mocks.request, resetPassword: mocks.reset, RESET_REQUEST_MESSAGE: "If an eligible account exists, a reset link will be emailed." }));
vi.mock("@/server/platform/logger", () => ({ logger: { warn: mocks.logWarn } }));
import { POST as requestReset } from "../forgot-password/route";
import { POST as reset } from "./route";
const input = { token: "a".repeat(64), password: "a long password", confirmPassword: "a long password" };
const request = (body: unknown) => new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); mocks.request.mockResolvedValue({ ok: true }); mocks.reset.mockResolvedValue({ ok: true }); });
describe("password recovery API", () => {
  it("returns the same response for any syntactically valid address, including throttled requests", async () => {
    const known = await requestReset(request({ email: " user@example.com " }));
    const unknown = await requestReset(request({ email: "unknown@example.com" }));
    expect(known.status).toBe(200); expect(unknown.status).toBe(200); expect(await known.json()).toEqual(await unknown.json());
    expect(mocks.request).toHaveBeenCalledWith("user@example.com");
  });
  it.each([null, [], { email: "bad" }, { email: "a".repeat(255) }])("rejects invalid request payloads", async (body) => {
    expect((await requestReset(request(body))).status).toBe(400); expect(mocks.request).not.toHaveBeenCalled();
  });
  it("consumes the exact validated token and password without requiring a session", async () => {
    const response = await reset(request(input)); expect(response.status).toBe(200);
    expect(mocks.reset).toHaveBeenCalledWith(input.token, input.password);
  });
  it.each(["a".repeat(12), "a".repeat(72), "é".repeat(36), "😀".repeat(18)])("accepts exact password policy boundaries: %s", async (password) => {
    const response = await reset(request({ ...input, password, confirmPassword: password }));
    expect(response.status).toBe(200);
    expect(mocks.reset).toHaveBeenCalledWith(input.token, password);
  });
  it.each([{ token: "short" }, { password: "short", confirmPassword: "short" }, { confirmPassword: "not the same" }, { password: "x".repeat(73), confirmPassword: "x".repeat(73) }, { password: "é".repeat(37), confirmPassword: "é".repeat(37) }])("rejects invalid reset fields", async (change) => {
    expect((await reset(request({ ...input, ...change }))).status).toBe(400); expect(mocks.reset).not.toHaveBeenCalled();
  });
  it("rejects malformed JSON for both endpoints", async () => {
    for (const handler of [requestReset, reset]) expect((await handler(new Request("http://localhost/api", { method: "POST", body: "{" }))).status).toBe(400);
  });
  it("reports expired/replayed links without a server error", async () => {
    mocks.reset.mockResolvedValueOnce({ ok: false, reason: "invalid-link" });
    const response = await reset(request(input));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "This reset link is invalid, expired, or already used. Request a new one." });
  });
  it("reports busy recovery as 503", async () => {
    mocks.request.mockResolvedValueOnce({ ok: false, reason: "busy" }); mocks.reset.mockResolvedValueOnce({ ok: false, reason: "busy" });
    expect((await requestReset(request({ email: "user@example.com" }))).status).toBe(503);
    const response = await reset(request(input));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "Could not reset your password. Please try again." });
  });
  it("reports unavailable recovery as 503", async () => {
    mocks.request.mockResolvedValueOnce({ ok: false, reason: "unavailable" });
    const response = await requestReset(request({ email: "user@example.com" }));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "Password recovery is temporarily unavailable. Please try again later." });
  });
  it("never exposes internal errors containing recovery data", async () => {
    mocks.request.mockRejectedValueOnce(new Error("private@example.com"));
    const response = await requestReset(request({ email: "user@example.com" }));
    expect(response.status).toBe(500); expect(mocks.logWarn).toHaveBeenCalledExactlyOnceWith("password_reset.request_failed", { errorType: "Error" }); expect(await response.text()).not.toContain("private@example.com");
  });
});
