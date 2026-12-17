import { Long, ObjectId, type ClientSession, type Db } from "mongodb";
import type { AcceptedBidResponse } from "@/domain/types/auction-events";
import { completionReminderDueAt } from "@/domain/listing/transaction-completion";
import { clearedSchedule, listingPredicates } from "./listing-guards";
import { decodeListing, listingProjection, type ListingField, type ReviewStatus } from "@/domain/listing/listing-codec";

type AuctionDocument = {
  _id: ObjectId;
  userId: ObjectId;
  year: number | Long;
  make: string;
  model: string;
  status?: string | null;
  result?: string | null;
  reviewStatus?: ReviewStatus | null;
  reviewRevision?: number | Long | null;
  scheduleId?: string | null;
  startingSoonReminderAt?: Date | null;
  auctionStartsAt?: Date | null;
  auctionEndsAt?: Date | null;
  finalizedAt?: Date | null;
  startingBid?: number | Long | null;
  currentBid?: number | Long | null;
  bidIncrement?: number | Long | null;
  reservePrice?: number | Long | null;
  highestBidderId?: ObjectId | null;
  biddersIds?: ObjectId[];
  watchersIds?: ObjectId[];
  endingSoonReminderAt?: Date | null;
  completionReminderDueAt?: Date | null;
  updatedAt?: Date | null;
};
const auctionFields = [
  "userId",
  "year",
  "make",
  "model",
  "status",
  "result",
  "reviewStatus",
  "reviewRevision",
  "scheduleId",
  "auctionStartsAt",
  "auctionEndsAt",
  "startingBid",
  "currentBid",
  "bidIncrement",
  "reservePrice",
  "highestBidderId",
  "biddersIds",
  "watchersIds",
] as const satisfies readonly ListingField[];
const projection = listingProjection(auctionFields);
function integer(value: number | Long): number {
  const result = Long.isLong(value) ? value.toNumber() : value;
  if (!Number.isSafeInteger(result)) throw new Error("Invalid auction integer");
  return result;
}
function text(value: string): string {
  if (typeof value !== "string") throw new Error("Invalid auction string");
  return value;
}
const auction = (document: AuctionDocument) => decodeListing(document, auctionFields);
export type AuctionListing = ReturnType<typeof auction>;
type Submission = {
  _id: ObjectId;
  userId: ObjectId;
  key: string;
  listingId: ObjectId;
  amount: number | Long;
  response: AcceptedBidResponse;
  createdAt: Date;
};

export function auctionRepositories(database: Db, session?: ClientSession) {
  const listings = database.collection<AuctionDocument>("Listing");
  const users = database.collection<{
    _id: ObjectId;
    name?: string | null;
    BidOnListIds?: ObjectId[];
    updatedAt: Date;
  }>("User");
  const submissions = database.collection<Submission>("BidSubmission");
  const options = { session };
  const previousState = (listing: AuctionListing) => ({
    _id: new ObjectId(listing.id),
    status: "LIVE",
    auctionEndsAt: listing.auctionEndsAt,
    // A native null match includes missing fields, preserving the old OR filter.
    currentBid:
      listing.currentBid === null ? null : Long.fromNumber(listing.currentBid),
  });
  const reminderFilter = (now: Date, windowEnd: Date) => ({
    status: "LIVE",
    endingSoonReminderAt: null,
    auctionEndsAt: { $gt: now, $lte: windowEnd },
  });
  return {
    auctions: {
      async find(id: string) {
        if (!ObjectId.isValid(id)) return null;
        const document = await listings.findOne(
          { _id: new ObjectId(id) },
          { ...options, projection },
        );
        return document ? auction(document) : null;
      },
      async scheduledActions(now: Date, windowEnd: Date, limit: number) {
        const rows = await listings.find({
          status: "UPCOMING", reviewStatus: "APPROVED", scheduleId: { $type: "string" },
          $or: [
            { auctionStartsAt: { $lte: now } },
            { auctionStartsAt: { $gt: now, $lte: windowEnd }, startingSoonReminderAt: null },
          ],
        }, { ...options, projection: { _id: 1, auctionStartsAt: 1 } }).sort({ auctionStartsAt: 1, _id: 1 }).limit(limit).toArray();
        return rows.map(row => ({ id: row._id.toHexString(), due: row.auctionStartsAt! <= now }));
      },
      async claimStartingReminder(id: string, now: Date, windowEnd: Date) {
        const row = await listings.findOneAndUpdate({
          _id: new ObjectId(id), status: "UPCOMING", reviewStatus: "APPROVED", scheduleId: { $type: "string" },
          auctionStartsAt: { $gt: now, $lte: windowEnd }, startingSoonReminderAt: null,
        }, { $set: { startingSoonReminderAt: now } }, { ...options, returnDocument: "after", projection });
        return row ? auction(row) : null;
      },
      async clearSchedule(listing: AuctionListing, now: Date) {
        const result = await listings.updateOne(
          { _id: new ObjectId(listing.id), ...listingPredicates.startable(listing), scheduleId: listing.scheduleId },
          { $set: { ...clearedSchedule, updatedAt: now } },
          options,
        );
        return result.modifiedCount === 1;
      },
      async schedule(listing: AuctionListing, scheduleId: string, data: {
        auctionStartsAt: Date; auctionEndsAt: Date; startingBid: number; bidIncrement: number;
      }, now: Date) {
        const result = await listings.updateOne(
          { _id: new ObjectId(listing.id), ...listingPredicates.startable(listing), scheduleId: listing.scheduleId },
          { $set: {
            ...data, scheduleId, status: "UPCOMING", startingSoonReminderAt: null,
            startingBid: Long.fromNumber(data.startingBid), bidIncrement: Long.fromNumber(data.bidIncrement), updatedAt: now,
          } },
          options,
        );
        return result.modifiedCount === 1;
      },
      async start(
        listing: AuctionListing,
        data: {
          auctionStartsAt: Date;
          auctionEndsAt: Date;
          startingBid: number;
          bidIncrement: number;
        },
        now = data.auctionStartsAt,
      ) {
        const result = await listings.updateOne(
          {
            _id: new ObjectId(listing.id),
            ...listingPredicates.startable(listing),
            scheduleId: listing.scheduleId,
          },
          {
            $set: {
              ...data,
              startingBid: Long.fromNumber(data.startingBid),
              bidIncrement: Long.fromNumber(data.bidIncrement),
              status: "LIVE",
              ...(listing.scheduleId && { scheduleId: null, startingSoonReminderAt: null }),
              updatedAt: now,
            },
          },
          options,
        );
        return { count: result.modifiedCount };
      },
      async claimBid(
        listing: AuctionListing,
        data: { amount: number; userId: string; auctionEndsAt: Date },
        now: Date,
      ) {
        const result = await listings.updateOne(
          previousState(listing),
          {
            $set: {
              currentBid: Long.fromNumber(data.amount),
              highestBidderId: new ObjectId(data.userId),
              auctionEndsAt: data.auctionEndsAt,
              updatedAt: now,
            },
            $addToSet: { biddersIds: new ObjectId(data.userId) },
          },
          options,
        );
        return { count: result.modifiedCount };
      },
      async createBid(data: {
        amount: number;
        userId: string;
        listingId: string;
        createdAt: Date;
      }) {
        const userId = new ObjectId(data.userId),
          listingId = new ObjectId(data.listingId);
        const user = await users.findOne(
          { _id: userId },
          { ...options, projection: { name: 1 } },
        );
        if (!user) throw new Error("Bidder not found");
        const name = user.name == null ? null : text(user.name);
        const id = new ObjectId();
        await database
          .collection("Bid")
          .insertOne(
            {
              _id: id,
              amount: Long.fromNumber(data.amount),
              userId,
              listingId,
              createdAt: data.createdAt,
            },
            options,
          );
        // Both sides of the former list-backed connect live in this session:
        // Listing.biddersIds was updated by claimBid; User.BidOnListIds here.
        const result = await users.updateOne(
          { _id: userId },
          {
            $addToSet: { BidOnListIds: listingId },
            $set: { updatedAt: data.createdAt },
          },
          options,
        );
        if (!result.matchedCount) throw new Error("Bidder not found");
        return {
          id: id.toHexString(),
          amount: data.amount,
          userId: userId.toHexString(),
          listingId: listingId.toHexString(),
          createdAt: data.createdAt,
          user: { name },
        };
      },
      async finish(
        listing: AuctionListing,
        result: "SOLD" | "RESERVE_NOT_MET",
        now: Date,
      ) {
        const updated = await listings.updateOne(
          previousState(listing),
          { $set: {
            status: "ENDED", result, finalizedAt: now, updatedAt: now,
            completionReminderDueAt: result === "SOLD" && listing.highestBidderId && listing.highestBidderId !== listing.userId
              ? completionReminderDueAt(now) : null,
          } },
          options,
        );
        return { count: updated.modifiedCount };
      },
      async expired(now: Date, limit: number) {
        return (
          await listings
            .find(
              { status: "LIVE", auctionEndsAt: { $lte: now } },
              { ...options, projection },
            )
            .sort({ auctionEndsAt: 1 })
            .limit(limit)
            .toArray()
        ).map(auction);
      },
      async reminderCandidates(now: Date, windowEnd: Date, limit: number) {
        return (
          await listings
            .find(reminderFilter(now, windowEnd), {
              ...options,
              projection: { _id: 1 },
            })
            .sort({ auctionEndsAt: 1 })
            .limit(limit)
            .toArray()
        ).map((item) => ({ id: item._id.toHexString() }));
      },
      async claimReminder(id: string, now: Date, windowEnd: Date) {
        const document = await listings.findOneAndUpdate(
          { _id: new ObjectId(id), ...reminderFilter(now, windowEnd) },
          { $set: { endingSoonReminderAt: now, updatedAt: now } },
          { ...options, returnDocument: "after", projection },
        );
        return document ? auction(document) : null;
      },
    },
    bidSubmissions: {
      async find(userId: string, key: string) {
        const document = await submissions.findOne(
          { userId: new ObjectId(userId), key },
          { ...options, projection: { listingId: 1, amount: 1, response: 1 } },
        );
        return document
          ? {
              listingId: document.listingId.toHexString(),
              amount: integer(document.amount),
              response: document.response,
            }
          : null;
      },
      async create(
        data: {
          userId: string;
          key: string;
          listingId: string;
          amount: number;
          response: AcceptedBidResponse;
        },
        now: Date,
      ) {
        await submissions.insertOne(
          {
            _id: new ObjectId(),
            userId: new ObjectId(data.userId),
            key: data.key,
            listingId: new ObjectId(data.listingId),
            amount: Long.fromNumber(data.amount),
            response: data.response,
            createdAt: now,
          },
          options,
        );
      },
    },
  };
}
