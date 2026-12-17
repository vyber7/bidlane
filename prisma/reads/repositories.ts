import {
  MongoAndExpr,
  MongoOrExpr,
  MongoFieldFilter as field,
  MongoExistsExpr,
} from "@prisma/orm-mongo/query-ast";
import { ObjectId } from "mongodb";
import type { DatabaseV8 } from "../v8/client";
import type { Bid, Listing } from "@/domain/types/database";
import { decodeListing, publicReserve, type ListingField } from "@/domain/listing/listing-codec";
import { listingTitle } from "@/domain/listing/listing-display";
import type { BidWithListing, SoldListing } from "@/domain/types/account";
import type { RecentBid } from "@/domain/types";
import { completionFields, soldAuction } from "@/domain/listing/transaction-completion";
import { publicListingFilter } from "../listing-visibility";
import { sellerAnalytics } from "./seller-analytics";
import { readMarketplaceAnalytics } from "./marketplace-analytics";
import type { AnalyticsWindow } from "@/domain/marketplace-analytics";

const vehicleFields = [
  "year",
  "make",
  "model",
  "location",
  "status",
  "result",
  "startingBid",
  "currentBid",
  "reservePrice",
  "coverImage",
  "scheduleId",
  "auctionStartsAt",
  "auctionEndsAt",
] as const satisfies readonly ListingField[];
function vehicle(row: object) {
  const { reservePrice, scheduleId, auctionStartsAt, ...card } = decodeListing(row, vehicleFields);
  const scheduledStart = card.status === "UPCOMING" && scheduleId ? auctionStartsAt : null;
  return { ...card, scheduledStart, ...publicReserve(card.currentBid, reservePrice) };
}
const listing = (row: object) => decodeListing(row);
const bid = (row: Bid): Bid => ({
  id: row.id,
  amount: row.amount,
  createdAt: row.createdAt,
  listingId: row.listingId,
  userId: row.userId,
});

// These are nontransactional reads. Native session-bound writes stay in
// prisma/native; ORM includes and queries cannot join a native transaction.
export function createReadRepositories({
  db,
  database,
}: Pick<DatabaseV8, "db" | "database">) {
  const bidAuthors = async (rows: { userId: string }[]) => {
    const ids = [...new Set(rows.map((row) => row.userId))];
    const users = ids.length
      ? await db.orm.User.where(field.in("id", ids)).select("id", "name").all()
      : [];
    return new Map(users.map((user) => [user.id, { name: user.name }]));
  };
  const contacts = async (ids: string[]) => {
    if (!ids.length)
      return new Map<string, { name: string | null; email: string | null }>();
    const users = await db.orm.User.where(field.in("id", [...new Set(ids)]))
      .select("id", "name", "email")
      .all();
    return new Map(
      users.map((user) => [user.id, { name: user.name, email: user.email }]),
    );
  };
  return {
    marketplace: {
      analytics: (window: AnalyticsWindow) => readMarketplaceAnalytics(database, window),
    },
    listings: {
      async find(id: string) {
        if (!ObjectId.isValid(id)) return null;
        const row = await db.orm.Listing.where({ id }).first();
        return row ? listing(row) : null;
      },
      async public() {
        return (
          await db.orm.Listing.where(publicListingFilter.read())
            .orderBy({ createdAt: -1 })
            .all()
        ).map(listing);
      },
      /** Up to `limit` live Auctions other than `exceptId`, ending soonest first. */
      async liveExcept(exceptId: string, limit: number) {
        return (
          await db.orm.Listing.where({ status: "LIVE" })
            .where(field.neq("id", exceptId))
            .orderBy({ auctionEndsAt: 1, id: 1 })
            .limit(limit)
            .all()
        ).map(listing);
      },
      async sold(limit: number) {
        return (
          await db.orm.Listing.where({ status: "ENDED", result: "SOLD" })
            .where(
              MongoAndExpr.of([
                field.isNotNull("currentBid"),
                MongoExistsExpr.exists("currentBid"),
              ]),
            )
            .orderBy({ auctionEndsAt: -1 })
            .limit(limit)
            .all()
        ).map(listing);
      },
      async owned(userId: string) {
        return (
          await db.orm.Listing.where({ userId })
            .orderBy({ createdAt: -1 })
            .all()
        ).map(listing);
      },
      // The current ORM has no count terminal. Keep indexed native counts on
      // the same pool, without loading all matching documents into memory.
      count(status?: string) {
        return database
          .collection("Listing")
          .countDocuments(status ? { status } : {});
      },
    },
    bids: {
      async latestForListings(
        listings: Pick<Listing, "id" | "year" | "make" | "model" | "coverImage" | "images">[],
      ): Promise<RecentBid[]> {
        if (!listings.length) return [];
        const byId = new Map(listings.map((listing) => [listing.id, listing]));
        const rows = await db.orm.Bid.where(field.in("listingId", [...byId.keys()]))
          .orderBy({ createdAt: -1, id: -1 })
          .limit(10)
          .select("id", "amount", "listingId", "userId")
          .all();
        const authors = await bidAuthors(rows);
        return rows.map((row) => {
          const vehicle = byId.get(row.listingId)!;
          return {
            id: row.id,
            amount: row.amount,
            bidderName: authors.get(row.userId)?.name ?? null,
            listingId: row.listingId,
            auctionTitle: listingTitle(vehicle),
            coverImage: vehicle.coverImage || vehicle.images[0] || null,
          };
        });
      },
      async forListing(listingId: string) {
        if (!ObjectId.isValid(listingId)) return [];
        const rows = await db.orm.Bid.where({ listingId })
          .orderBy({ amount: -1 })
          .all();
        const names = await bidAuthors(rows);
        return rows.map((row) => {
          const user = names.get(row.userId);
          if (!user) throw new Error("Bid author not found");
          return { ...bid(row), user };
        });
      },
      async forUser(userId: string): Promise<BidWithListing[]> {
        const rows = await db.orm.Bid.where({ userId })
          .orderBy({ createdAt: -1 })
          .include("listing")
          .all();
        return rows.map((row) => {
          if (!row.listing) throw new Error("Bid listing not found");
          return { ...bid(row), listing: listing(row.listing) };
        });
      },
    },
    sellers: {
      analytics(userId: string) {
        return sellerAnalytics({ db, database }, userId);
      },
      async find(id: string) {
        if (!ObjectId.isValid(id)) return null;
        const row = await db.orm.User.where({ id })
          .select("id", "name", "image", "createdAt", "emailVerified")
          .first();
        return row
          ? {
              id: row.id,
              name: row.name,
              image: row.image,
              createdAt: row.createdAt,
              emailVerified: Boolean(row.emailVerified),
            }
          : null;
      },
      async identity(id: string) {
        const row = await db.orm.User.where({ id })
          .select("name", "emailVerified")
          .first();
        return row
          ? { name: row.name, emailVerified: Boolean(row.emailVerified) }
          : null;
      },
      salesCount(userId: string) {
        return database
          .collection("Listing")
          .countDocuments({
            userId: new ObjectId(userId),
            status: "ENDED",
            result: "SOLD",
          });
      },
      async active(userId: string) {
        return (
          await db.orm.Listing.where({ userId })
            .where(publicListingFilter.read())
            .where(field.in("status", ["LIVE", "UPCOMING", null]))
            .select("id", ...vehicleFields)
            .orderBy({ createdAt: -1 })
            .limit(12)
            .all()
        ).map(vehicle);
      },
      async sales(userId: string, page: number) {
        return (
          await db.orm.Listing.where({
            userId,
            status: "ENDED",
            result: "SOLD",
          })
            .select("id", ...vehicleFields)
            .orderBy({ auctionEndsAt: -1, id: -1 })
            .offset((page - 1) * 12)
            .limit(12)
            .all()
        ).map(vehicle);
      },
    },
    shipments: {
      async forUser(userId: string): Promise<SoldListing[]> {
        const rows = await db.orm.Listing.where(soldAuction)
          .where(
            MongoOrExpr.of([
              field.eq("userId", userId),
              field.eq("highestBidderId", userId),
            ]),
          )
          .select(
            "id",
            "status",
            "result",
            "userId",
            "year",
            "make",
            "model",
            "location",
            "coverImage",
            "currentBid",
            "startingBid",
            "auctionEndsAt",
            "updatedAt",
            "createdAt",
            "highestBidderId",
            "handoffFailedAt",
            ...Object.values(completionFields).flatMap((roles) => Object.values(roles)),
          )
          .orderBy({ auctionEndsAt: -1 })
          .all();
        const users = await contacts(
          rows.flatMap((row) => [
            row.userId,
            ...(row.highestBidderId ? [row.highestBidderId] : []),
          ]),
        );
        return rows.map((row) => {
          const user = users.get(row.userId);
          if (!user) throw new Error("Listing seller not found");
          return {
            id: row.id,
            status: row.status,
            result: row.result,
            userId: row.userId,
            highestBidderId: row.highestBidderId,
            handoffFailedAt: row.handoffFailedAt,
            paymentBuyerConfirmedAt: row.paymentBuyerConfirmedAt,
            paymentSellerConfirmedAt: row.paymentSellerConfirmedAt,
            paperworkBuyerConfirmedAt: row.paperworkBuyerConfirmedAt,
            paperworkSellerConfirmedAt: row.paperworkSellerConfirmedAt,
            pickupBuyerConfirmedAt: row.pickupBuyerConfirmedAt,
            pickupSellerConfirmedAt: row.pickupSellerConfirmedAt,
            year: row.year,
            make: row.make,
            model: row.model,
            location: row.location,
            coverImage: row.coverImage,
            currentBid: row.currentBid,
            startingBid: row.startingBid,
            auctionEndsAt: row.auctionEndsAt,
            updatedAt: row.updatedAt,
            createdAt: row.createdAt,
            user,
            highestBidder: row.highestBidderId
              ? (users.get(row.highestBidderId) ?? null)
              : null,
          };
        });
      },
    },
  };
}
