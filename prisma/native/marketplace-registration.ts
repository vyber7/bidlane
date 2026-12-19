import { randomUUID } from "node:crypto";
import { isDuplicateKey } from "./transaction-errors";
import { ObjectId, type ClientSession, type Db } from "mongodb";
import { agreements, registeredAs, smsCooldownSeconds, type MarketplaceRegistration, type RegistrationRole } from "@/domain/account/marketplace-registration";

export type Registration = MarketplaceRegistration & {
  _id: string;
  revision: string;
  registrationLock?: ObjectId;
  sentAt?: Date | null;
  challenge?: string;
  providerId?: string;
};

type PhoneChallenge = { userId: string; phone: string; challenge: string; providerId: string };

export function marketplaceRegistrationRepository(db: Db, session?: ClientSession) {
  const records = db.collection<Registration>("MarketplaceRegistration");
  const find = (userId: string) => records.findOne({ _id: userId }, { session });
  // Write to the contact record so both actions serialize with phone changes
  // under snapshot isolation. Leave the Profile revision intact.
  function lock(userId: string) {
    if (!session?.inTransaction()) throw new Error("Registration check requires a transaction");
    return records.findOneAndUpdate(
      { _id: userId }, { $set: { registrationLock: new ObjectId() } }, { session },
    );
  }
  return {
    find,
    async saveDetails(userId: string, revision: string | null, legalName: string, newPhone?: string) {
      const previous = await find(userId);
      const phone = newPhone ?? previous?.phone;
      if (!phone) return null;
      if (previous?.phone === phone && previous.legalName === legalName) return previous;
      if ((previous?.revision ?? null) !== revision) return null;
      const details = { legalName, phone, revision: randomUUID() };
      if (!previous) {
        const record = { _id: userId, ...details };
        try {
          await records.insertOne(record, { session });
          return record;
        } catch (error) {
          if (isDuplicateKey(error)) return null;
          throw error;
        }
      }
      return records.findOneAndUpdate(
        { _id: userId, revision: previous.revision },
        { $set: details, ...(phone !== previous.phone && { $unset: { phoneVerifiedAt: "" as const, challenge: "" as const, providerId: "" as const } }) },
        { session, returnDocument: "after" },
      );
    },
    // Consume the form revision before contacting Twilio. Only a successful send
    // replaces the previous challenge, so a failed resend leaves its code usable.
    async reserveSend(userId: string, revision: string, nextRevision: string, now: Date) {
      const reserved = await records.updateOne(
        { _id: userId, revision, phoneVerifiedAt: null,
          $or: [{ sentAt: null }, { sentAt: { $lte: new Date(+now - smsCooldownSeconds * 1000) } }] },
        { $set: { revision: nextRevision, sentAt: now } }, { session },
      );
      return reserved.matchedCount === 1;
    },
    sent({ userId, challenge, phone, providerId }: PhoneChallenge, revision: string) {
      return records.findOneAndUpdate(
        { _id: userId, revision, phone, phoneVerifiedAt: null }, { $set: { providerId, challenge } }, { session, returnDocument: "after" },
      );
    },
    verify({ userId, challenge, phone, providerId }: PhoneChallenge) {
      return records.findOneAndUpdate(
        { _id: userId, challenge, phone, providerId, phoneVerifiedAt: null },
        { $set: { phoneVerifiedAt: new Date() }, $unset: { providerId: "" } }, { session, returnDocument: "after" },
      );
    },
    /** Accepts the role's current agreement, keeping the original time when repeated. */
    async accept(userId: string, role: RegistrationRole) {
      const { version, versionField, acceptedField } = agreements[role];
      // The verified-contact rule from the domain module, as a query, so acceptance is atomic.
      const contact = { _id: userId, legalName: /\S/, phone: /\S/, phoneVerifiedAt: { $type: "date" as const } };
      const updated = await records.findOneAndUpdate(
        { ...contact, $or: [{ [versionField]: { $ne: version } }, { [acceptedField]: null }] },
        { $set: { [versionField]: version, [acceptedField]: new Date() } }, { session, returnDocument: "after" },
      );
      return updated ?? records.findOne({ ...contact, [versionField]: version }, { session });
    },
    async allowBid(userId: string) {
      return registeredAs(await lock(userId), "bidder");
    },
    async allowSubmission(userId: string) {
      return registeredAs(await lock(userId), "seller");
    },
  };
}
