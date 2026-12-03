import {
  Long,
  ObjectId,
  type ClientSession,
  type Db,
  type Filter,
} from "mongodb";
import type { EmailOutcome, LeasedEmail } from "@/domain/email/email-outbox";
import type { RecoveryEmail } from "@/domain/email/recovery-email";

type ResetDocument = {
  _id: string;
  email: string;
  nonce: string;
  tokenHash: string;
  requestedAt: Date;
  expiresAt: Date;
  userId: ObjectId | null;
  sessionVersion: string | null;
  usedAt: Date | null;
};
type ResetInput = Omit<ResetDocument, "_id" | "userId"> & {
  id: string;
  userId: string | null;
};
type EmailDocument = {
  _id: string;
  email: string;
  kind: string;
  resetId: string | null;
  nonce: string | null;
  status: string;
  attempts: number | Long;
  nextAttemptAt: Date;
  lockedUntil: Date | null;
  lockToken: string | null;
  createdAt: Date;
  lastError?: string | null;
  sentAt?: Date | null;
  providerId?: string | null;
};
/**
 * A recovery email under an outbox lease. Only the reset it was queued for is
 * stored: the email itself is rebuilt on every attempt and never saved.
 */
export type LeasedRecoveryEmail = LeasedEmail<RecoveryEmail> & {
  kind: string;
  /** The address the email was requested for. */
  email: string;
  resetId: string | null;
  nonce: string | null;
};
type EmailInput = {
  id: string;
  email: string;
  kind: string;
  resetId?: string;
  nonce?: string;
  nextAttemptAt: Date;
};
type PasswordUser = {
  _id: ObjectId;
  email?: string | null;
  hashedPassword?: string | null;
  sessionVersion?: string | null;
  updatedAt?: Date;
};
const resetResult = (record: ResetDocument | null) =>
  record && {
    id: record._id,
    email: record.email,
    nonce: record.nonce,
    tokenHash: record.tokenHash,
    requestedAt: record.requestedAt,
    expiresAt: record.expiresAt,
    userId: record.userId?.toHexString() ?? null,
    sessionVersion: record.sessionVersion ?? null,
    usedAt: record.usedAt ?? null,
  };
const lease = (id: string, token: string): Filter<EmailDocument> => ({
  _id: id,
  status: "SENDING",
  lockToken: token,
});
const finished = (outcome: EmailOutcome) => {
  switch (outcome.status) {
    case "SENT":
      return {
        status: outcome.status,
        sentAt: outcome.sentAt,
        providerId: outcome.providerId,
        lastError: null,
      };
    case "PENDING":
      return {
        status: outcome.status,
        lastError: outcome.reason,
        nextAttemptAt: outcome.nextAttemptAt,
      };
    default:
      return { status: outcome.status, lastError: outcome.reason };
  }
};
const eligible = (now: Date): Filter<EmailDocument> => ({
  $or: [
    { status: "PENDING", nextAttemptAt: { $lte: now } },
    { status: "SENDING", lockedUntil: { $lte: now } },
  ],
});

export function recoveryRepositories(database: Db, session?: ClientSession) {
  const resets = database.collection<ResetDocument>("PasswordReset");
  const emails = database.collection<EmailDocument>("RecoveryEmail");
  const users = database.collection<PasswordUser>("User");
  return {
    passwordResets: {
      async find(id: string) {
        return resetResult(await resets.findOne({ _id: id }, { session }));
      },
      async findByTokenHash(tokenHash: string) {
        return resetResult(await resets.findOne({ tokenHash }, { session }));
      },
      replace(input: ResetInput) {
        const { id, userId, ...data } = input;
        return resets.updateOne(
          { _id: id },
          { $set: { ...data, userId: userId ? new ObjectId(userId) : null } },
          { upsert: true, session },
        );
      },
      async claim(
        record: { id: string; tokenHash: string; nonce: string },
        now: Date,
      ) {
        const result = await resets.updateOne(
          {
            _id: record.id,
            tokenHash: record.tokenHash,
            nonce: record.nonce,
            usedAt: { $eq: null, $exists: true },
            expiresAt: { $gt: now },
          },
          { $set: { usedAt: now } },
          { session },
        );
        return { count: result.modifiedCount };
      },
      async bind(
        record: { id: string; nonce: string },
        now: Date,
        user: { userId: string; sessionVersion: string },
      ) {
        const result = await resets.updateOne(
          {
            _id: record.id,
            nonce: record.nonce,
            usedAt: { $eq: null, $exists: true },
            expiresAt: { $gt: now },
          },
          {
            $set: {
              userId: new ObjectId(user.userId),
              sessionVersion: user.sessionVersion,
            },
          },
          { session },
        );
        // Binding the same user/version again is a successful idempotent match.
        return { count: result.matchedCount };
      },
      deleteBefore(expiresAt: Date) {
        return resets.deleteMany(
          { expiresAt: { $lt: expiresAt } },
          { session },
        );
      },
    },
    recoveryEmails: {
      enqueue(input: EmailInput) {
        const { id, ...data } = input;
        return emails.insertOne(
          {
            ...data,
            _id: id,
            resetId: input.resetId ?? null,
            nonce: input.nonce ?? null,
            status: "PENDING",
            attempts: Long.ZERO,
            createdAt: new Date(),
            lockedUntil: null,
            lockToken: null,
          },
          { session },
        );
      },
      async candidates(now: Date, limit: number) {
        const rows = await emails
          .find(eligible(now), { projection: { _id: 1 }, session })
          .sort({ createdAt: 1 })
          .limit(limit)
          .toArray();
        return rows.map((row) => ({ id: row._id }));
      },
      async claim(
        id: string,
        { now, token, lockedUntil }: { now: Date; token: string; lockedUntil: Date },
      ) {
        const result = await emails.updateOne(
          { _id: id, ...eligible(now) },
          {
            $set: { status: "SENDING", lockToken: token, lockedUntil },
            $inc: { attempts: Long.ONE },
          },
          { session },
        );
        return { count: result.modifiedCount };
      },
      async findLeased(
        id: string,
        token: string,
      ): Promise<LeasedRecoveryEmail | null> {
        const record = await emails.findOne(lease(id, token), { session });
        return (
          record && {
            id: record._id,
            attempts: Long.isLong(record.attempts)
              ? record.attempts.toNumber()
              : record.attempts,
            // Recovery rows record no first send attempt. Creation is never
            // later, so the deduplication window can only close early.
            firstAttemptAt: record.createdAt,
            savedEmail: null,
            kind: record.kind,
            email: record.email,
            resetId: record.resetId ?? null,
            nonce: record.nonce ?? null,
          }
        );
      },
      async finish(id: string, token: string, outcome: EmailOutcome) {
        const result = await emails.updateOne(
          lease(id, token),
          { $set: { ...finished(outcome), lockedUntil: null, lockToken: null } },
          { session },
        );
        return { count: result.modifiedCount };
      },
      deleteCompletedBefore(createdAt: Date) {
        return emails.deleteMany(
          {
            status: { $in: ["SENT", "SKIPPED", "FAILED"] },
            createdAt: { $lt: createdAt },
          },
          { session },
        );
      },
    },
    recoveryUsers: {
      async find(id: string) {
        const user = await users.findOne(
          { _id: new ObjectId(id) },
          {
            projection: {
              _id: 1,
              email: 1,
              hashedPassword: 1,
              sessionVersion: 1,
            },
            session,
          },
        );
        return (
          user && {
            id: user._id.toHexString(),
            email: user.email ?? null,
            hashedPassword: user.hashedPassword ?? null,
            sessionVersion: user.sessionVersion ?? null,
          }
        );
      },
      async updatePassword(
        user: { id: string; email: string; hashedPassword: string },
        data: { hashedPassword: string; sessionVersion: string },
        now: Date,
      ) {
        const result = await users.updateOne(
          {
            _id: new ObjectId(user.id),
            email: user.email,
            hashedPassword: user.hashedPassword,
          },
          {
            $set: { ...data, updatedAt: now },
          },
          { session },
        );
        return { count: result.modifiedCount };
      },
    },
  };
}
