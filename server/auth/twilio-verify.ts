import "server-only";

import type { RateLimited } from "@/server/quotas/quota-admission";
import { smsCooldownSeconds } from "@/domain/account/marketplace-registration";

type Result = RateLimited | { ok: true; sid: string } | { ok: false; reason: "invalid-code" | "expired" | "sms-unavailable" };

export async function verifySms(phone: string, check?: { sid: string; code: string }): Promise<Result> {
  const account = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const service = process.env.TWILIO_VERIFY_SERVICE_SID;
  const unavailable = { ok: false, reason: "sms-unavailable" } as const;
  if (!account || !token || !service || !/^VA[0-9a-f]{32}$/i.test(service)) return unavailable;
  try {
    const path = check ? "VerificationCheck" : "Verifications";
    const response = await fetch(`https://verify.twilio.com/v2/Services/${service}/${path}`, {
      method: "POST",
      headers: { Authorization: "Basic " + Buffer.from(account + ":" + token).toString("base64") },
      body: new URLSearchParams(check ? { VerificationSid: check.sid, Code: check.code } : { To: phone, Channel: "sms" }),
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      cache: "no-store",
    });
    if (response.status === 429) {
      const seconds = Number(response.headers.get("Retry-After"));
      const minimum = check ? 1 : smsCooldownSeconds;
      const retryAfter = Number.isSafeInteger(seconds) && seconds > 0 ? Math.max(minimum, seconds) : smsCooldownSeconds;
      return { ok: false, reason: "rate-limited", retryAfter };
    }
    if (check && response.status === 404) return { ok: false, reason: "expired" };
    if (!response.ok) return unavailable;
    const result = await response.json();
    if (result.to !== phone || typeof result.sid !== "string" || !/^VE[0-9a-f]{32}$/i.test(result.sid)) return unavailable;
    if (check) {
      if (result.sid !== check.sid) return unavailable;
      if (result.status === "pending") return { ok: false, reason: "invalid-code" };
      if (result.status !== "approved") return { ok: false, reason: "expired" };
    } else if (result.status !== "pending") return unavailable;
    return { ok: true, sid: result.sid };
  } catch {
    // Upstream errors can contain credentials, numbers and codes.
    return unavailable;
  }
}
