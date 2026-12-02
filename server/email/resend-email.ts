import "server-only";

import { EmailProviderError, type EmailAdapter } from "./email-adapter";

// The only module that reads the email provider's configuration.
function configuration() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from || /[\r\n]/.test(from)) return null;
  return { apiKey, from };
}

export const resendEmailAdapter: EmailAdapter = {
  sender: () => configuration()?.from ?? null,

  async send(message, idempotencyKey) {
    const config = configuration();
    if (!config) throw new EmailProviderError("not_configured", true);
    let response: Response;
    try {
      response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new EmailProviderError("network_error", true);
    }
    if (!response.ok) {
      // Store provider codes only; response messages can contain email addresses.
      const body = await response.json().catch(() => null);
      const name =
        typeof body?.name === "string" && /^[a-z_]{1,80}$/.test(body.name)
          ? body.name
          : `http_${response.status}`;
      const retryHeader = response.headers.get("retry-after");
      const retryAfterMs = retryHeader
        ? Number.isFinite(Number(retryHeader))
          ? Number(retryHeader) * 1000
          : Date.parse(retryHeader) - Date.now()
        : 0;
      const retryable =
        response.status >= 500 ||
        [408, 429, 401, 403].includes(response.status) ||
        (response.status === 409 && name !== "invalid_idempotent_request");
      throw new EmailProviderError(
        name,
        retryable,
        Number.isFinite(retryAfterMs) ? Math.max(0, Math.min(retryAfterMs, 3600000)) : 0,
        [429, 401, 403].includes(response.status),
      );
    }
    const body = await response.json().catch(() => null);
    if (typeof body?.id !== "string" || !body.id)
      throw new EmailProviderError("invalid_provider_response", true);
    return body.id as string;
  },
};
