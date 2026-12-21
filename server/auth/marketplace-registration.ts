import { acceptedAgreement, agreements, phoneVerified, smsCooldownSeconds, type RegistrationProgress } from "@/domain/account/marketplace-registration";
import { acceptedRole, type RegistrationRequest } from "@/domain/schemas/marketplace-registration";
import { getNativeRepositories } from "@/server/platform/native-repositories";

import { randomUUID } from "node:crypto";
import type { Registration } from "@/prisma/native/marketplace-registration";
import { verifySms } from "./twilio-verify";
import { checkAbuseLimit, type AbuseLimitRejection } from "@/server/quotas/abuse-limits";

export function registrationProgress(record: Registration | null): RegistrationProgress {
  return {
    legalName: record?.legalName ?? "",
    revision: record?.revision ?? null,
    destination: record?.phone && (record.challenge || record.phoneVerifiedAt)
      ? "••• " + record.phone.slice(-4)
      : record?.phone ?? "",
    verified: phoneVerified(record),
    accepted: { bidder: acceptedAgreement(record, "bidder"), seller: acceptedAgreement(record, "seller") },
    challenge: record?.providerId ? record.challenge ?? null : null,
  };
}

type Outcome =
  | { ok: true; progress: RegistrationProgress }
  | { ok: false; reason: "unverified" | "stale" | "agreement-changed" | "invalid-code" | "expired" | "sms-unavailable" }
  | ({ ok: false } & AbuseLimitRejection);

const stale = { ok: false, reason: "stale" } as const;
function result(record: Registration | null): Outcome {
  return record ? { ok: true, progress: registrationProgress(record) } : stale;
}

export async function updateRegistration(user: { id: string; emailVerified?: Date | null }, request: RegistrationRequest): Promise<Outcome> {
  if (!user.emailVerified && request.action !== "name") return { ok: false, reason: "unverified" };
  const userId = user.id;
  const records = getNativeRepositories().marketplaceRegistrations;
  if (request.action === "name")
    return result(await records.saveDetails(userId, request.revision, request.legalName));
  if (request.action === "details")
    return result(await records.saveDetails(userId, request.revision, request.legalName, request.phone));
  if (request.action === "accept-bidder" || request.action === "accept-seller") {
    const role = acceptedRole[request.action];
    if (request.version !== agreements[role].version) return { ok: false, reason: "agreement-changed" };
    return result(await records.accept(userId, role));
  }

  const record = await records.find(userId);
  if (!record?.phone) return stale;
  const { phone } = record;
  if (request.action === "send") {
    if (record.phoneVerifiedAt) return stale;
    const now = new Date();
    const remaining = record.sentAt && +record.sentAt + smsCooldownSeconds * 1000 - +now;
    if (remaining && remaining > 0) return { ok: false, reason: "rate-limited", retryAfter: Math.ceil(remaining / 1000) };
    if (record.revision !== request.revision) return stale;
    const quota = await checkAbuseLimit("smsSend", userId, +now, phone);
    if (!quota.ok) return quota;
    const nextRevision = randomUUID();
    if (!await records.reserveSend(userId, record.revision, nextRevision, now))
      return { ok: false, reason: "rate-limited", retryAfter: smsCooldownSeconds };
    const sent = await verifySms(phone);
    if (!sent.ok) return sent;
    return result(await records.sent({ userId, phone, challenge: randomUUID(), providerId: sent.sid }, nextRevision));
  }

  if (record.challenge !== request.challenge) return stale;
  if (record.phoneVerifiedAt) return result(record);
  if (!record.providerId) return stale;
  const quota = await checkAbuseLimit("smsCheck", userId, Date.now(), phone);
  if (!quota.ok) return quota;
  const checked = await verifySms(phone, { sid: record.providerId, code: request.code });
  if (!checked.ok) return checked;
  return result(await records.verify({ userId, phone, challenge: request.challenge, providerId: checked.sid }));
}
