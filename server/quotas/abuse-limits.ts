import { createHmac } from "node:crypto";
import { admitQuota, type QuotaPolicy } from "./quota-admission";

const minute = 60_000, hour = 60 * minute;
const budgets = {
  login: { global: [[100, minute], [1000, hour]], subject: [[10, 15 * minute]] },
  registration: { global: [[10, minute], [100, hour]], subject: [[3, hour]] },
  bid: { global: [[600, minute]], subject: [[30, minute]] },
  comment: { global: [[120, minute]], subject: [[5, minute], [30, hour]] },
} as const;
export type AbuseAction = keyof typeof budgets;

function abuseQuota(action: AbuseAction): QuotaPolicy {
  const { global, subject } = budgets[action];
  return {
    store: "abuse",
    // Live buckets are named by their window end.
    bucketIds: "window-end",
    // Never persist email addresses or trust caller-supplied forwarding
    // headers; global budgets also bound rotating accounts and addresses.
    subjectIdentity: (subject) => {
      const secret = process.env.NEXTAUTH_SECRET;
      if (!secret) throw new Error("Missing quota key");
      return createHmac("sha256", secret).update(`bidlane:abuse:${action}:${subject.trim().toLowerCase()}`).digest("hex");
    },
    global: global.map(([limit, windowMs]) => ({ key: `${action}:global:${windowMs}`, limit, windowMs })),
    subject: subject.map(([limit, windowMs]) => ({
      key: (identity: string) => `${action}:subject:${identity}:${windowMs}`, limit, windowMs,
    })),
  };
}

/** The quota each abuse-limited action is admitted under. */
export const abuseQuotas = Object.fromEntries(
  (Object.keys(budgets) as AbuseAction[]).map((action) => [action, abuseQuota(action)]),
) as Record<AbuseAction, QuotaPolicy>;

/**
 * Whether an abuse quota admits the action. A refusal is either the quota
 * being exhausted until `retryAfter` seconds pass, or the quota store being
 * unavailable, which refuses the action rather than leaving it unlimited.
 */
export type AbuseLimitRejection = { reason: "rate-limited"; retryAfter: number } | { reason: "unavailable" };
export type AbuseLimitOutcome = { ok: true } | ({ ok: false } & AbuseLimitRejection);

export async function checkAbuseLimit(action: AbuseAction, subject: string, now = Date.now()): Promise<AbuseLimitOutcome> {
  try {
    const admission = await admitQuota(abuseQuotas[action], subject, now);
    return admission.admitted ? { ok: true } : { ok: false, reason: "rate-limited", retryAfter: admission.retryAfter };
  } catch {
    // A quota outage must not expose an unlimited expensive-work path.
    return { ok: false, reason: "unavailable" };
  }
}
