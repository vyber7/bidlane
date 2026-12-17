import { ObjectId, type ClientSession, type Db, type Long } from "mongodb";
import {
  completionFields,
  completionReminderDueAt,
  soldAuction,
  transactionCompletion,
  type CompletionFields,
  type CompletionStep,
} from "@/domain/listing/transaction-completion";
import { transactionAccess } from "@/domain/listing/listing-capabilities";
import { decodeListing, listingProjection } from "@/domain/listing/listing-codec";

type CompletionDocument = CompletionFields & {
  _id: ObjectId;
  userId: ObjectId;
  highestBidderId: ObjectId;
  status: string;
  result: string;
  year: number | Long;
  make: string;
  model: string;
  handoffFailedAt?: Date | null;
  completionReminderDueAt?: Date | null;
  completionReminderClaimedFor?: Date | null;
};

const confirmations = Object.values(completionFields).flatMap((roles) => Object.values(roles));
const checklistFields = ["userId", "highestBidderId", "status", "result", "handoffFailedAt", ...confirmations] as const;
const saleFields = ["completionReminderDueAt", "year", "make", "model", ...checklistFields] as const;
const projection = listingProjection(checklistFields);
const saleProjection = listingProjection(saleFields);
const saleFilter = {
  ...soldAuction,
  userId: { $type: "objectId" as const },
  highestBidderId: { $type: "objectId" as const },
  $expr: { $ne: ["$userId", "$highestBidderId"] },
};

function saleDetails(document: object) {
  const listing = decodeListing(document, saleFields);
  if (!listing.highestBidderId) throw new Error("Missing buyer in Sold transaction");
  return { ...listing, highestBidderId: listing.highestBidderId };
}

export function completionRepository(database: Db, session?: ClientSession) {
  const listings = database.collection<CompletionDocument>("Listing");
  const participantFilter = (id: string, viewer: ObjectId) => ({
    ...saleFilter,
    _id: new ObjectId(id),
    $or: [{ userId: viewer }, { highestBidderId: viewer }],
  });
  const due = (now: Date) => ({ ...saleFilter, handoffFailedAt: null, completionReminderDueAt: { $lte: now } });

  async function participant(id: string, userId: string) {
    if (!ObjectId.isValid(id) || !ObjectId.isValid(userId)) return null;
    const viewer = new ObjectId(userId);
    const row = await listings.findOne(participantFilter(id, viewer), { session, projection });
    if (!row) return null;
    const listing = decodeListing(row, checklistFields);
    const access = transactionAccess(listing, viewer.toHexString());
    if (!access?.canRead) return null;
    return {
      checklist: { role: access.role, failed: !access.canComplete, completion: transactionCompletion(listing) },
      participants: { userId: row.userId, highestBidderId: row.highestBidderId },
    };
  }

  return {
    async find(id: string, userId: string) {
      return (await participant(id, userId))?.checklist ?? null;
    },
    async confirm(id: string, userId: string, step: CompletionStep, completed: boolean, now: Date) {
      const current = await participant(id, userId);
      if (!current) return null;
      const { checklist, participants } = current;
      if (checklist.failed) return "failed" as const;
      const { role, completion } = checklist;
      // A replay must neither notify again nor postpone a pending reminder.
      if (Boolean(completion[step][role]) === completed) return { checklist, confirmedSale: null };
      const field = completionFields[step][role];
      const row = await listings.findOneAndUpdate(
        {
          _id: new ObjectId(id), ...soldAuction, ...participants, handoffFailedAt: null,
          [field]: completed ? null : { $type: "date" },
        },
        [
          { $set: { [field]: completed ? now : null, completionReminderClaimedFor: null } },
          // Evaluate the whole checklist after changing just the caller's field.
          { $set: { completionReminderDueAt: {
            $cond: [{ $and: confirmations.map(key => `$${key}`) }, null, completionReminderDueAt(now)],
          } } },
        ],
        { session, projection: saleProjection, returnDocument: "after" },
      );
      if (!row) return null;
      const sale = saleDetails(row);
      return {
        checklist: { role, failed: false, completion: transactionCompletion(sale) },
        confirmedSale: completed ? sale : null,
      };
    },
    async reminderCandidates(now: Date, limit: number) {
      const rows = await listings.find(due(now), { session, projection: { _id: 1 } })
        .sort({ completionReminderDueAt: 1, _id: 1 }).limit(limit).toArray();
      return rows.map(row => ({ id: row._id.toHexString() }));
    },
    async claimReminder(id: string, now: Date) {
      const row = await listings.findOneAndUpdate(
        { _id: new ObjectId(id), ...due(now) },
        // Keep the exact deadline for delivery until the next checklist change.
        [{ $set: { completionReminderClaimedFor: "$completionReminderDueAt", completionReminderDueAt: null } }],
        { session, projection: saleProjection, returnDocument: "before" },
      );
      if (!row) return null;
      const sale = saleDetails(row);
      if (!sale.completionReminderDueAt) throw new Error("Missing completion reminder deadline");
      return { sale, completion: transactionCompletion(sale), dueAt: sale.completionReminderDueAt };
    },
  };
}
