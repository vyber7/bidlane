import { createHmac } from "node:crypto";
import { getNativeRepositories } from "@/server/platform/native-repositories";

const minute = 60_000, hour = 60 * minute;
export const abusePolicies = {
  login: { global: [[100, minute], [1000, hour]], subject: [[10, 15 * minute]] },
  registration: { global: [[10, minute], [100, hour]], subject: [[3, hour]] },
  bid: { global: [[600, minute]], subject: [[30, minute]] },
  comment: { global: [[120, minute]], subject: [[5, minute], [30, hour]] },
} as const;
export type AbuseAction = keyof typeof abusePolicies;

/**
 * Whether an abuse quota admits the action. A refusal is either the quota
 * being exhausted until `retryAfter` seconds pass, or the quota store being
 * unavailable, which refuses the action rather than leaving it unlimited.
 */
export type AbuseLimitRejection = { reason: "rate-limited"; retryAfter: number } | { reason: "unavailable" };
export type AbuseLimitOutcome = { ok: true } | ({ ok: false } & AbuseLimitRejection);

/** Seconds until the quota window ending at `end` closes, or 0 when the bucket still has room. */
async function quotaRetryAfter(key: string, limit: number, windowMs: number, now: number, mode: "check" | "consume" = "consume") {
  const end = (Math.floor(now / windowMs) + 1) * windowMs;
  const id = `${key}:${end}`;
  const retryAfter = Math.max(1, Math.ceil((end - now) / 1000));
  if (mode === "check") {
    const bucket = await getNativeRepositories().quotas.abuse.read(id);
    return bucket && bucket.count >= limit ? retryAfter : 0;
  }
  const bucket = await getNativeRepositories().quotas.abuse.consume(id, new Date(end));
  return bucket.count > limit ? retryAfter : 0;
}

export async function checkAbuseLimit(action: AbuseAction, subject: string, now = Date.now()): Promise<AbuseLimitOutcome> {
  try {
    const secret = process.env.NEXTAUTH_SECRET;
    if (!secret) throw new Error("Missing quota key");
    // Never persist email addresses or trust caller-supplied forwarding headers.
    // Global budgets also bound rotating accounts/addresses on any deployment.
    const identity = createHmac("sha256", secret).update(`bidlane:abuse:${action}:${subject.trim().toLowerCase()}`).digest("hex");
    await getNativeRepositories().quotas.abuse.deleteExpired(new Date(now));
    const policy = abusePolicies[action];
    // Check without charging first to avoid new subject buckets after global
    // exhaustion. A passing read never replaces the final atomic increment.
    const budgets = [
      ...policy.global.map(([limit, windowMs]) => [`${action}:global:${windowMs}`, limit, windowMs, "check"] as const),
      ...policy.subject.map(([limit, windowMs]) => [`${action}:subject:${identity}:${windowMs}`, limit, windowMs, "consume"] as const),
      ...policy.global.map(([limit, windowMs]) => [`${action}:global:${windowMs}`, limit, windowMs, "consume"] as const),
    ];
    for (const [key, limit, windowMs, mode] of budgets) {
      const retryAfter = await quotaRetryAfter(key, limit, windowMs, now, mode);
      if (retryAfter) return { ok: false, reason: "rate-limited", retryAfter };
    }
    return { ok: true };
  } catch {
    // A quota outage must not expose an unlimited expensive-work path.
    return { ok: false, reason: "unavailable" };
  }
}
