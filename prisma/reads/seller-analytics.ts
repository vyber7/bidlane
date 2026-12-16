import { ObjectId, type Db } from "mongodb";
import { listingAnalytics, type ListingActivity } from "@/domain/account/seller-analytics";
import { decodeListing } from "@/domain/listing/listing-codec";
import type { DatabaseV8 } from "../v8/client";

const fields = [
  "userId", "year", "make", "model", "coverImage", "status", "result",
  "reviewStatus", "currentBid", "startingBid", "views", "seenIds", "watchersIds",
] as const;

// Count accepted bids and posted comments, including repeat authors. The
// Listing's bidder array only tracks distinct accounts and its comment arrays
// aren't populated. Group in Mongo so no comment bodies or bid histories travel.
async function activity(database: Db, collection: "Bid" | "Comment", listingIds: ObjectId[]) {
  const rows = await database.collection(collection)
    .aggregate<{ _id: ObjectId; count: number; authors: (ObjectId | null)[] }>([
      { $match: { listingId: { $in: listingIds } } },
      { $group: { _id: "$listingId", count: { $sum: 1 }, authors: { $addToSet: "$userId" } } },
    ]).toArray();
  return new Map<string, ListingActivity>(rows.map(row => [
    row._id.toHexString(),
    { count: row.count, authors: row.authors.flatMap(id => id ? [id.toHexString()] : []) },
  ]));
}

export async function sellerAnalytics({ db, database }: Pick<DatabaseV8, "db" | "database">, userId: string) {
  const rows = await db.orm.Listing.where({ userId })
    .select("id", ...fields)
    .orderBy({ createdAt: -1, id: -1 })
    .all();
  if (!rows.length) return [];

  const ids = rows.map(row => new ObjectId(row.id));
  const [bids, comments] = await Promise.all([
    activity(database, "Bid", ids),
    activity(database, "Comment", ids),
  ]);
  return rows.map(row => listingAnalytics(decodeListing(row, fields), bids.get(row.id), comments.get(row.id)));
}
