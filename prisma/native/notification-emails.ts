import { readSavedSearches } from "@/domain/schemas/saved-search";
import {
  Long,
  ObjectId,
  type ClientSession,
  type Db,
  type Document,
  type Filter,
} from "mongodb";
import type { NotificationEmail } from "@/domain/notifications/notification-email";
import { isNotificationKind } from "@/domain/types/account";
import { decodeListing, listingProjection } from "@/domain/listing/listing-codec";
import {
  emailedListingFields,
  type EmailedListing,
  type EmailedNotification,
} from "@/domain/notifications/notifications";
import type { EmailLease, EmailOutcome, LeasedEmail } from "@/domain/email/email-outbox";
import { emailOutboxFields } from "./email-outbox-fields";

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
const outbox = emailOutboxFields({
  status: "emailStatus",
  lockToken: "emailLockToken",
  lockedUntil: "emailLockedUntil",
  nextAttemptAt: "emailNextAttemptAt",
  lastError: "emailLastError",
  sentAt: "emailSentAt",
  providerId: "emailProviderId",
});
const lease = (id: string, token: string): Filter<EmailDocument> => ({
  _id: new ObjectId(id),
  ...outbox.heldBy(token),
});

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
    async claim(id: string, { now, token, lockedUntil }: EmailLease) {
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
                eventKey: 1,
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
                      reviewEmailsEnabled: 1,
                      auctionStartEmailsEnabled: 1,
                      savedSearchEmailsEnabled: 1,
                      savedSearches: 1,
                      completionEmailsEnabled: 1,
                      auctionResultEmailsEnabled: 1,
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
        eventKey: text(document.eventKey),
        kind: isNotificationKind(document.kind) ? document.kind : null,
        read: date(document.readAt) !== null,
        listingId: document.emailListingId?.toHexString() ?? null,
        savedSearches: document.kind === "search" ? readSavedSearches(user?.savedSearches) : undefined,
        recipient: user
          ? {
              email: user.email == null ? null : text(user.email),
              outbidEmailsEnabled: preference(user.outbidEmailsEnabled),
              endingSoonEmailsEnabled: preference(user.endingSoonEmailsEnabled),
              reviewEmailsEnabled: preference(user.reviewEmailsEnabled),
              auctionStartEmailsEnabled: user.auctionStartEmailsEnabled === true,
              savedSearchEmailsEnabled: user.savedSearchEmailsEnabled === true,
              completionEmailsEnabled: user.completionEmailsEnabled === true,
              auctionResultEmailsEnabled: preference(user.auctionResultEmailsEnabled),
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
        { $set: outbox.finished(outcome) },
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
