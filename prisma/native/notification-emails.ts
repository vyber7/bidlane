import {
  Long,
  ObjectId,
  type ClientSession,
  type Db,
  type Document,
  type Filter,
} from "mongodb";
import type { NotificationEmail } from "@/domain/notifications/outbid-email";
import { isNotificationKind } from "@/domain/types/account";
import { decodeListing, listingProjection } from "@/domain/listing/listing-codec";
import {
  emailedListingFields,
  type EmailedListing,
  type EmailedNotification,
} from "@/domain/notifications/notifications";
import type { EmailOutcome, LeasedEmail } from "@/domain/email/email-outbox";

/** A Notification under an outbox lease: what the outbox and the Notification email kind read. */
export type LeasedNotificationEmail = LeasedEmail<NotificationEmail> &
  EmailedNotification & { listingId: string | null };

type EmailStatus = "PENDING" | "SENDING" | "SENT" | "SKIPPED" | "FAILED";
type EmailDocument = {
  _id: ObjectId;
  userId: ObjectId;
  eventKey: string;
  kind: string;
  createdAt: Date;
  readAt?: Date | null;
  emailListingId?: ObjectId | null;
  emailStatus?: EmailStatus | null;
  emailAttempts?: number | Long | null;
  emailNextAttemptAt?: Date | null;
  emailLockedUntil?: Date | null;
  emailLockToken?: string | null;
  emailFirstAttemptAt?: Date | null;
  emailPayload?: NotificationEmail | null;
};
const integer = (value: unknown): number => {
  const result = Long.isLong(value) ? value.toNumber() : value;
  if (typeof result !== "number" || !Number.isSafeInteger(result))
    throw new Error("Invalid notification email integer");
  return result;
};
const date = (value: unknown): Date | null => {
  if (value == null) return null;
  if (!(value instanceof Date) || !Number.isFinite(value.getTime()))
    throw new Error("Invalid notification email date");
  return value;
};
const text = (value: unknown): string => {
  if (typeof value !== "string")
    throw new Error("Invalid notification email string");
  return value;
};
const preference = (value: unknown): boolean => {
  if (value == null) return true;
  if (typeof value !== "boolean")
    throw new Error("Invalid notification email preference");
  return value;
};
// Prisma's nullable-date lte matches explicit null, but excludes missing fields.
const eligible = (now: Date): Filter<EmailDocument> => ({
  $or: [
    {
      emailStatus: "PENDING",
      $or: [
        { emailNextAttemptAt: { $lte: now } },
        { emailNextAttemptAt: { $type: "null" } },
      ],
    },
    {
      emailStatus: "SENDING",
      $or: [
        { emailLockedUntil: { $lte: now } },
        { emailLockedUntil: { $type: "null" } },
      ],
    },
  ],
});
const lease = (id: string, token: string): Filter<EmailDocument> => ({
  _id: new ObjectId(id),
  emailStatus: "SENDING",
  emailLockToken: token,
});

const finished = (outcome: EmailOutcome) => {
  switch (outcome.status) {
    case "SENT":
      return {
        emailStatus: outcome.status,
        emailSentAt: outcome.sentAt,
        emailProviderId: outcome.providerId,
        emailLastError: null,
      };
    case "PENDING":
      return {
        emailStatus: outcome.status,
        emailLastError: outcome.reason,
        emailNextAttemptAt: outcome.nextAttemptAt,
      };
    default:
      return {
        emailStatus: outcome.status,
        emailLastError: outcome.reason,
        emailNextAttemptAt: null,
      };
  }
};

/** The Notification table's half of the Email outbox: its lease operations, and the Listing an email describes. */
export function notificationEmailRepository(
  database: Db,
  session?: ClientSession,
) {
  const collection = database.collection<EmailDocument>("Notification");
  const options = { session };
  return {
    async candidates(now: Date, limit: number) {
      return (
        await collection
          .find(eligible(now), { ...options, projection: { _id: 1 } })
          .sort({ createdAt: 1 })
          .limit(limit)
          .toArray()
      ).map((item) => ({ id: item._id.toHexString() }));
    },
    async claim(
      id: string,
      { now, token, lockedUntil }: { now: Date; token: string; lockedUntil: Date },
    ) {
      const result = await collection.updateOne(
        { _id: new ObjectId(id), ...eligible(now) },
        [
          {
            $set: {
              emailStatus: "SENDING",
              emailLockToken: { $literal: token },
              emailLockedUntil: lockedUntil,
              emailAttempts: { $add: ["$emailAttempts", Long.ONE] },
            },
          },
        ],
        options,
      );
      return { count: result.modifiedCount };
    },
    async findLeased(
      id: string,
      token: string,
    ): Promise<LeasedNotificationEmail | null> {
      const [document] = await collection
        .aggregate(
          [
            { $match: lease(id, token) },
            {
              $project: {
                userId: 1,
                kind: 1,
                readAt: 1,
                emailListingId: 1,
                emailAttempts: 1,
                emailFirstAttemptAt: 1,
                emailPayload: 1,
              },
            },
            {
              $lookup: {
                from: "User",
                localField: "userId",
                foreignField: "_id",
                pipeline: [
                  {
                    $project: {
                      _id: 0,
                      email: 1,
                      outbidEmailsEnabled: 1,
                      endingSoonEmailsEnabled: 1,
                    },
                  },
                ],
                as: "recipient",
              },
            },
          ],
          options,
        )
        .toArray();
      if (!document) return null;
      const user = document.recipient[0];
      return {
        id: document._id.toHexString(),
        attempts:
          document.emailAttempts == null ? 0 : integer(document.emailAttempts),
        firstAttemptAt: date(document.emailFirstAttemptAt),
        savedEmail: (document.emailPayload ??
          null) as NotificationEmail | null,
        userId: document.userId.toHexString(),
        kind: isNotificationKind(document.kind) ? document.kind : null,
        read: date(document.readAt) !== null,
        listingId: document.emailListingId?.toHexString() ?? null,
        recipient: user
          ? {
              email: user.email == null ? null : text(user.email),
              outbidEmailsEnabled: preference(user.outbidEmailsEnabled),
              endingSoonEmailsEnabled: preference(user.endingSoonEmailsEnabled),
            }
          : null,
      };
    },
    async prepare(
      id: string,
      token: string,
      payload: NotificationEmail,
      now: Date,
    ) {
      const result = await collection.updateOne(
        lease(id, token),
        { $set: { emailPayload: payload, emailFirstAttemptAt: now } },
        options,
      );
      return { count: result.matchedCount };
    },
    async finish(id: string, token: string, outcome: EmailOutcome) {
      const result = await collection.updateOne(
        lease(id, token),
        {
          $set: {
            ...finished(outcome),
            emailLockToken: null,
            emailLockedUntil: null,
          },
        },
        options,
      );
      return { count: result.modifiedCount };
    },
    async listing(id: string): Promise<EmailedListing | null> {
      const document: Document | null = await database
        .collection("Listing")
        .findOne(
          { _id: new ObjectId(id) },
          { ...options, projection: listingProjection(emailedListingFields) },
        );
      return document ? decodeListing(document, emailedListingFields) : null;
    },
  };
}
