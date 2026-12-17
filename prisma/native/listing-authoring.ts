import {
  Long,
  ObjectId,
  type ClientSession,
  type Db,
  type Document,
} from "mongodb";
import type { ValidatedListing } from "@/domain/schemas/listing";
import { decodeListing, isReviewStatus, listingProjection, type ListingField, type ReviewStatus } from "@/domain/listing/listing-codec";
import type { z } from "@/domain/schemas/zod";
import type { listingDecisionSchema } from "@/domain/schemas/listing-review";

import { upcomingFilter } from "../listing-visibility";
import { clearedSchedule, listingPredicates } from "./listing-guards";

export type { ReviewStatus };
type Decision = z.output<typeof listingDecisionSchema>;
const integer = (value: unknown): number => {
  const result = Long.isLong(value) ? value.toNumber() : value;
  if (typeof result !== "number" || !Number.isSafeInteger(result))
    throw new Error("Invalid listing integer");
  return result;
};
const text = (value: unknown): string => {
  if (typeof value !== "string") throw new Error("Invalid listing string");
  return value;
};
const nullableText = (value: unknown) => (value == null ? null : text(value));
const date = (value: unknown): Date => {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime()))
    throw new Error("Invalid listing date");
  return value;
};
const authoredFields = [
  "userId",
  "year",
  "make",
  "model",
  "miles",
  "location",
  "description",
  "images",
  "coverImage",
  "transmission",
  "drivetrain",
  "titleStatus",
  "serviceHistory",
  "modifications",
  "knownFlaws",
  "vin",
  "vehicleRecords",
  "reservePrice",
  "createdAt",
  "status",
  "reviewStatus",
  "reviewRevision",
  "reviewNote",
  "lastCorrectionKey",
  "lastCorrectionDigest",
  "lastCorrectionRevision",
  // The Auction fields Listing capabilities read the Auction phase from.
  "result",
  "handoffFailedAt",
  "highestBidderId",
  "scheduleId",
  "auctionStartsAt",
  "auctionEndsAt",
  "startingBid",
  "currentBid",
  "bidIncrement",
] as const satisfies readonly ListingField[];
const projection = listingProjection(authoredFields);
const queuedFields = ["year", "make", "model", "coverImage", "images", "createdAt", "reviewStatus", "reviewNote"] as const satisfies readonly ListingField[];
const listing = (document: Document) => decodeListing(document, authoredFields);
/** A Listing as its seller and administrators load it. */
export type AuthoredListing = ReturnType<typeof listing>;

/**
 * The seller's last applied Correction, recorded in the same write as the
 * revision it produces: its key, a digest of its content and that revision.
 */
export type CorrectionRecord = {
  lastCorrectionKey: string;
  lastCorrectionDigest: string;
  lastCorrectionRevision: number;
};

/** Fields a Correction may change, plus the Review state and Correction record it leaves behind. */
export type CorrectedListing = Partial<
  Omit<ValidatedListing, "vin" | "images"> & {
    vin: string | null;
    images: readonly string[];
    coverImage: string;
  }
> & {
  reviewStatus: "PENDING";
  reviewNote: null;
  reviewRevision: number;
} & CorrectionRecord;

export function listingAuthoringRepository(
  database: Db,
  session?: ClientSession,
) {
  const collection = database.collection<Document & { images: string[] }>(
    "Listing",
  );
  const users = database.collection("User");
  const reviews = database.collection("ListingReview");
  const options = { session };
  const find = async (id: string) => {
    if (!ObjectId.isValid(id)) return null;
    const document = await collection.findOne(
      { _id: new ObjectId(id) },
      { ...options, projection },
    );
    return document ? listing(document) : null;
  };
  return {
    find,
    async ownedListing(id: string, userId: string) {
      const document = await collection.findOne(
        { _id: new ObjectId(id), userId: new ObjectId(userId) },
        { ...options, projection: { _id: 1 } },
      );
      return document ? { id: document._id.toHexString() } : null;
    },
    async create(userId: string, data: ValidatedListing, now: Date) {
      const owner = new ObjectId(userId);
      if (
        !(await users.findOne(
          { _id: owner },
          { ...options, projection: { _id: 1 } },
        ))
      )
        throw new Error("Listing owner not found");
      const id = new ObjectId();
      // Only validated seller fields may enter the document; all server-owned
      // state and formerly implicit Prisma defaults are supplied explicitly.
      await collection.insertOne(
        {
          _id: id,
          userId: owner,
          year: Long.fromNumber(data.year),
          make: data.make,
          model: data.model,
          miles: Long.fromNumber(data.miles),
          location: data.location,
          description: data.description,
          images: [...data.images],
          coverImage: data.images[0] ?? null,
          transmission: data.transmission,
          drivetrain: data.drivetrain,
          titleStatus: data.titleStatus,
          serviceHistory: data.serviceHistory,
          modifications: data.modifications,
          knownFlaws: data.knownFlaws,
          vin: data.vin ?? null,
          vehicleRecords: data.vehicleRecords ?? null,
          reservePrice:
            data.reservePrice == null
              ? null
              : Long.fromNumber(data.reservePrice),
          createdAt: now,
          updatedAt: now,
          lastCommentAt: now,
          views: Long.ONE,
          status: "UPCOMING",
          result: null,
          reviewStatus: "PENDING",
          reviewRevision: Long.ZERO,
          reviewNote: null,
          isFeatured: false,
          auctionStartsAt: null,
          auctionEndsAt: null,
          endingSoonReminderAt: null,
          startingBid: null,
          currentBid: null,
          bidIncrement: null,
          highestBidderId: null,
          biddersIds: [],
          seenIds: [],
          watchersIds: [],
          commentsIds: [],
          commenterIds: [],
        },
        options,
      );
      return { id: id.toHexString() };
    },
    async reviewQueue(page: number, filter: ReviewStatus) {
      const documents = await collection
        .aggregate(
          [
            {
              $match: {
                ...upcomingFilter(),
                reviewStatus:
                  filter === "PENDING" ? { $in: ["PENDING", null] } : filter,
              },
            },
            { $sort: { createdAt: 1, _id: 1 } },
            { $skip: (page - 1) * 20 },
            { $limit: 21 },
            {
              $project: {
                ...listingProjection(queuedFields),
                images: { $slice: ["$images", 1] },
                userId: 1,
              },
            },
            {
              $lookup: {
                from: "User",
                localField: "userId",
                foreignField: "_id",
                pipeline: [{ $project: { _id: 0, name: 1 } }],
                as: "seller",
              },
            },
          ],
          options,
        )
        .toArray();
      return documents.map((item) => {
        if (!item.seller[0]) throw new Error("Listing owner not found");
        return {
          ...decodeListing(item, queuedFields),
          user: { name: nullableText(item.seller[0].name) },
        };
      });
    },
    async reviewDetail(id: string) {
      const record = await find(id);
      if (!record) return null;
      const user = await users.findOne(
        { _id: new ObjectId(record.userId) },
        { ...options, projection: { name: 1, email: 1 } },
      );
      if (!user) throw new Error("Listing owner not found");
      const history = await reviews
        .find({ listingId: new ObjectId(id) }, options)
        .sort({ createdAt: -1 })
        .limit(50)
        .toArray();
      return {
        ...record,
        user: {
          name: nullableText(user.name),
          email: nullableText(user.email),
        },
        reviews: history.map((item) => {
          const decision = item.decision;
          if (!isReviewStatus(decision)) throw new Error("Invalid review decision");
          return {
            id: item._id.toHexString(),
            listingId: item.listingId.toHexString(),
            reviewerId: item.reviewerId.toHexString(),
            reviewerName: text(item.reviewerName),
            decision,
            reason: nullableText(item.reason),
            revision: integer(item.revision),
            createdAt: date(item.createdAt),
          };
        }),
      };
    },
    async setFeatured(id: string, isFeatured: boolean, now: Date) {
      const updated = await collection.updateOne(
        { _id: new ObjectId(id), ...listingPredicates.public() },
        { $set: { isFeatured, updatedAt: now } },
        options,
      );
      return updated.matchedCount === 1;
    },
    async setReview(id: string, input: Decision, now: Date, cancelSchedule = false) {
      const updated = await collection.updateOne(
        {
          _id: new ObjectId(id),
          ...listingPredicates.reviewable({ reviewRevision: input.revision }),
        },
        {
          $set: {
            ...(cancelSchedule && clearedSchedule),
            reviewStatus: input.decision,
            reviewNote: input.reason || null,
            reviewRevision: Long.fromNumber(input.revision + 1),
            updatedAt: now,
          },
        },
        options,
      );
      return { count: updated.modifiedCount };
    },
    async addReview(
      id: string,
      input: Decision,
      admin: { id: string; name: string | null },
      now: Date,
    ) {
      await reviews.insertOne(
        {
          _id: new ObjectId(),
          listingId: new ObjectId(id),
          reviewerId: new ObjectId(admin.id),
          reviewerName: admin.name || "Admin",
          decision: input.decision,
          reason: input.reason || null,
          revision: Long.fromNumber(input.revision + 1),
          createdAt: now,
        },
        options,
      );
    },
    /**
     * The one guarded save for a Correction: it writes only when the seller's
     * Listing is still Upcoming at the revision the Correction was checked
     * against. The Correction's key is recorded in the same write as the revision
     * it produces, so of two concurrent retries of one Correction only one applies.
     */
    async saveCorrection(
      id: string,
      userId: string,
      revision: number,
      changes: CorrectedListing,
      now: Date,
      scheduleId: string | null = null,
    ) {
      const {
        year,
        miles,
        reservePrice,
        reviewRevision,
        lastCorrectionRevision,
        images,
        ...storedAsIs
      } = changes;
      const updated = await collection.updateOne(
        {
          _id: new ObjectId(id),
          ...listingPredicates.correctable({ userId, reviewRevision: revision }),
          scheduleId,
        },
        {
          $set: {
            ...(scheduleId && clearedSchedule),
            // Fields a Correction leaves out are kept, never written as null.
            ...Object.fromEntries(
              Object.entries(storedAsIs).filter(
                ([, value]) => value !== undefined,
              ),
            ),
            ...(year !== undefined && { year: Long.fromNumber(year) }),
            ...(miles !== undefined && { miles: Long.fromNumber(miles) }),
            ...(reservePrice !== undefined && {
              reservePrice:
                reservePrice == null ? null : Long.fromNumber(reservePrice),
            }),
            ...(images !== undefined && { images: [...images] }),
            reviewRevision: Long.fromNumber(reviewRevision),
            lastCorrectionRevision: Long.fromNumber(lastCorrectionRevision),
            updatedAt: now,
          },
        },
        options,
      );
      return { count: updated.modifiedCount };
    },
  };
}
