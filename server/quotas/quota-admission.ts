import type { NativeRepositories } from "@/prisma/native/repositories";
import { getNativeRepositories } from "@/server/platform/native-repositories";

/** A budget allows `limit` admissions per fixed window of `windowMs`. */
export type QuotaBudget = { limit: number; windowMs: number };

/**
 * A named quota. Each budget's `key` names its counter; a subject budget's key
 * is built from the subject's stored identity (see `subjectIdentity`).
 */
export type QuotaPolicy = {
  /** The counter collection this quota charges. */
  store: keyof NativeRepositories["quotas"];
  /** Budgets shared by every subject: checked first, charged last. */
  global: readonly (QuotaBudget & { key: string })[];
  /** Budgets for one subject, charged in order. */
  subject: readonly (QuotaBudget & { key: (identity: string) => string })[];
  /**
   * Turns the caller's subject into the identity stored in bucket ids: a hash
   * for personal data, or the subject as is when it is not. Throwing reports an outage.
   */
  subjectIdentity: (subject: string) => string;
  /**
   * How a bucket id names its window, kept per policy so live windows carry
   * over: `${key}:${window index}` or `${key}:${window end in ms}`.
   */
  bucketIds: "window-index" | "window-end";
};

/** Admitted, or refused until at least `retryAfter` (≥ 1) seconds pass. */
export type QuotaAdmission = { admitted: true } | { admitted: false; retryAfter: number };

/** The outcome a command or route returns when a quota refuses it. */
export type RateLimited = { ok: false; reason: "rate-limited"; retryAfter: number };

/** A refused admission as the rate-limited outcome, or null when admitted. */
export function rateLimited(admission: QuotaAdmission): RateLimited | null {
  return admission.admitted ? null : { ok: false, reason: "rate-limited", retryAfter: admission.retryAfter };
}

/**
 * Decides whether `subject` may act under `policy` at `now`, charging its
 * budgets when admitted. It purges expired buckets, checks the global budgets
 * without charging them (so global exhaustion creates no subject buckets),
 * charges the subject budgets (so an exhausted subject never spends the shared
 * allowance), then charges the global budgets, which settles concurrent
 * admissions atomically. It stops at the first budget that refuses.
 *
 * A store failure rejects; each caller decides what an outage means.
 */
export async function admitQuota(policy: QuotaPolicy, subject: string, now = Date.now()): Promise<QuotaAdmission> {
  const identity = policy.subjectIdentity(subject);
  const store = getNativeRepositories().quotas[policy.store];
  await store.deleteExpired(new Date(now));

  const bucket = (key: string, windowMs: number) => {
    const index = Math.floor(now / windowMs);
    const end = (index + 1) * windowMs;
    return {
      id: `${key}:${policy.bucketIds === "window-end" ? end : index}`,
      end,
      // Round up and never answer 0, which a caller could take as "now".
      retryAfter: Math.max(1, Math.ceil((end - now) / 1000)),
    };
  };
  /** Charges one budget's bucket, answering the refusal when that overspends it. */
  const charge = async (key: string, { limit, windowMs }: QuotaBudget): Promise<QuotaAdmission | null> => {
    const { id, end, retryAfter } = bucket(key, windowMs);
    const charged = await store.consume(id, new Date(end));
    return charged.count > limit ? { admitted: false, retryAfter } : null;
  };

  for (const { key, limit, windowMs } of policy.global) {
    const { id, retryAfter } = bucket(key, windowMs);
    const current = await store.read(id);
    if (current && current.count >= limit) return { admitted: false, retryAfter };
  }
  for (const budget of policy.subject) {
    const refused = await charge(budget.key(identity), budget);
    if (refused) return refused;
  }
  for (const budget of policy.global) {
    const refused = await charge(budget.key, budget);
    if (refused) return refused;
  }
  return { admitted: true };
}
