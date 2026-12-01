import type { OutbidEmailPayload } from "@/domain/notifications/outbid-email";

export function getEmailConfiguration() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  const origin = process.env.NEXTAUTH_URL;
  if (!apiKey || !from || !origin || /[\r\n]/.test(from)) return null;
  try {
    const url = new URL(origin);
    if (
      url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname)
      )
    )
      return null;
    if (url.username || url.password) return null;
    return { apiKey, from, origin: url.origin };
  } catch {
    return null;
  }
}

export class EmailProviderError extends Error {
  constructor(
    public code: string,
    public retryable: boolean,
    public retryAfterMs = 0,
    public stopBatch = false,
  ) {
    super(code);
  }
}

export async function sendEmail(
  apiKey: string,
  payload: OutbidEmailPayload,
  idempotencyKey: string,
) {
  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(payload),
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
      Number.isFinite(retryAfterMs)
        ? Math.max(0, Math.min(retryAfterMs, 3600000))
        : 0,
      [429, 401, 403].includes(response.status),
    );
  }
  const body = await response.json().catch(() => null);
  if (typeof body?.id !== "string" || !body.id)
    throw new EmailProviderError("invalid_provider_response", true);
  return body.id as string;
}

// Preserve notification delivery’s existing idempotency namespace.
export function sendOutbidEmail(apiKey: string, payload: OutbidEmailPayload, notificationId: string) {
  return sendEmail(apiKey, payload, `outbid/${notificationId}`);
}
