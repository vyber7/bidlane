import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildOutbidEmail } from "@/domain/notifications/notification-email";
import { EmailProviderError } from "./email";
import { resendEmailAdapter } from "./resend-email";

const fetchMock = vi.fn();
const message = () =>
  buildOutbidEmail({
    from: "BidLane <alerts@example.com>",
    origin: "https://bidlane.example",
    to: "buyer@example.com",
    vehicle: "2020 Porsche 911",
    listingId: "abcdef0123456789abcdef01",
  });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("RESEND_API_KEY", "test-key");
  vi.stubEnv("EMAIL_FROM", "alerts@example.com");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Resend email adapter", () => {
  it("reads the sender only when an API key and a single-line sender address are set", () => {
    expect(resendEmailAdapter.sender()).toBe("alerts@example.com");
    vi.stubEnv("EMAIL_FROM", "alerts@example.com\r\nBcc: x@example.com");
    expect(resendEmailAdapter.sender()).toBeNull();
    vi.stubEnv("EMAIL_FROM", "");
    expect(resendEmailAdapter.sender()).toBeNull();
    vi.stubEnv("EMAIL_FROM", "alerts@example.com");
    vi.stubEnv("RESEND_API_KEY", " ");
    expect(resendEmailAdapter.sender()).toBeNull();
  });

  it("posts to Resend with the caller's idempotency key", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ id: "provider-id" }));
    await expect(resendEmailAdapter.send(message(), "outbid/notification-id")).resolves.toBe("provider-id");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        headers: {
          Authorization: "Bearer test-key",
          "Content-Type": "application/json",
          "Idempotency-Key": "outbid/notification-id",
        },
        body: JSON.stringify(message()),
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("omits the idempotency header when the caller gives no key", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ id: "provider-id" }));
    await resendEmailAdapter.send(message());
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ Authorization: "Bearer test-key", "Content-Type": "application/json" });
  });

  it("refuses to send without configuration", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    await expect(resendEmailAdapter.send(message(), "id")).rejects.toMatchObject({ code: "not_configured", retryable: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [429, "rate_limit_exceeded", true, true],
    [503, "service_unavailable", true, false],
    [409, "concurrent_idempotent_requests", true, false],
    [409, "invalid_idempotent_request", false, false],
    [422, "validation_error", false, false],
    [401, "invalid_api_key", true, true],
  ])(
    "classifies %s / %s without exposing the provider's message",
    async (status, name, retryable, stopBatch) => {
      fetchMock.mockResolvedValueOnce(
        Response.json(
          { name, message: "secret-key buyer@example.com" },
          { status, headers: { "Retry-After": "120" } },
        ),
      );
      await expect(resendEmailAdapter.send(message(), "id")).rejects.toMatchObject({
        code: name,
        message: name,
        retryable,
        stopBatch,
        retryAfterMs: 120000,
      });
    },
  );

  it("retries network failures and ambiguous success responses", async () => {
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    await expect(resendEmailAdapter.send(message(), "id")).rejects.toBeInstanceOf(EmailProviderError);
    fetchMock.mockResolvedValueOnce(Response.json({}));
    await expect(resendEmailAdapter.send(message(), "id")).rejects.toMatchObject({
      retryable: true,
      code: "invalid_provider_response",
    });
  });
});
