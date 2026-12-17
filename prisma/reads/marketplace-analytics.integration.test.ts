import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Long, ObjectId, type Document } from "mongodb";
import ConnectionString from "mongodb-connection-string-url";
import { createDatabaseV8, type DatabaseV8 } from "../v8/client";
import { createReadRepositories } from "./repositories";
import { createNativeRepositories } from "../native/repositories";
import { ensureNativeIndexes } from "../native/indexes.mjs";
import { analyticsWindow } from "@/domain/marketplace-analytics";
import { emptyDraftPayload } from "@/domain/schemas/listing-draft";

const url = process.env.NATIVE_TEST_DATABASE_URL;
const now = new Date("2026-12-16T12:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);

describe.skipIf(!url)("marketplace analytics on a local replica set", () => {
  let connection: DatabaseV8;
  const analytics = (days: 30 | null) =>
    createReadRepositories(connection).marketplace.analytics(analyticsWindow(days, now));

  beforeAll(async () => {
    const parsed = new ConnectionString(url!);
    if (
      parsed.hosts.length !== 1 ||
      !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) ||
      !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)
    )
      throw new Error("Analytics tests require a loopback bidlane_test_native_ database");
    parsed.pathname += "_marketplace";
    connection = createDatabaseV8(parsed.toString());
    await connection.mongoClient.connect();
    await connection.database.dropDatabase();
    await ensureNativeIndexes(connection.database);
  }, 30_000);
  beforeEach(async () => {
    for (const item of await connection.database.listCollections().toArray())
      await connection.database.collection(item.name).deleteMany({});
  });
  afterAll(async () => {
    if (connection) {
      await connection.database.dropDatabase();
      await connection.close();
    }
  }, 30_000);

  async function auction(fields: Document, bidderIds: ObjectId[] = []) {
    const listingId = new ObjectId();
    await connection.database.collection("Listing").insertOne({ _id: listingId, ...fields });
    if (bidderIds.length)
      await connection.database.collection("Bid").insertMany(bidderIds.map((userId, index) => ({
        listingId, userId, amount: Long.fromNumber(1000 * (index + 1)), createdAt: now,
      })));
  }

  it("rates finalized Auctions, keeping zero-bid ones and counting each bidder once", async () => {
    const [a, b, c, d, e] = Array.from({ length: 5 }, () => new ObjectId());
    await auction({ status: "ENDED", result: "SOLD", auctionEndsAt: daysAgo(2) }, [a, b, a]);
    await auction({ status: "ENDED", result: "RESERVE_NOT_MET", auctionEndsAt: daysAgo(5) }, [a, c]);
    await auction({ status: "ENDED", result: "RESERVE_NOT_MET", auctionEndsAt: daysAgo(10) });
    await auction({ status: "ENDED", result: "SOLD", auctionEndsAt: daysAgo(60) }, [d]);
    // Both Open and Closing Auctions are LIVE until Finalization.
    await auction({ status: "LIVE", auctionEndsAt: daysAgo(-1) }, [e]);
    await auction({ status: "LIVE", auctionEndsAt: daysAgo(1) }, [e]);
    // A malformed historical row without a Result is also excluded.
    await auction({ status: "ENDED", auctionEndsAt: daysAgo(1) }, [e]);

    expect((await analytics(30)).auctions).toEqual({
      ended: 3, sold: 1, withBids: 2, bids: 5, distinctBidders: 3, bidderEntries: 4,
    });
    expect((await analytics(null)).auctions).toEqual({
      ended: 4, sold: 2, withBids: 3, bids: 6, distinctBidders: 4, bidderEntries: 5,
    });
  });

  it("reports zeros for a marketplace without Results", async () => {
    expect(await analytics(30)).toEqual({
      auctions: { ended: 0, sold: 0, withBids: 0, bids: 0, distinctBidders: 0, bidderEntries: 0 },
      drafts: [],
    });
  });

  it("groups each Draft by current state and the step where the seller last saved", async () => {
    const native = createNativeRepositories(connection.database);
    const seller = await native.users.create({ email: "seller@example.com", name: "Seller", emailVerified: now });
    const drafts = connection.database.collection("ListingDraft");
    const draft = (created: number, updated: number, fields: Document) => drafts.insertOne({
      _id: new ObjectId(), userId: new ObjectId(seller.id), revision: Long.ONE, lastSaveKey: crypto.randomUUID(),
      publishedListingId: null, deletedAt: null, createdAt: daysAgo(created), updatedAt: daysAgo(updated), ...fields,
    });
    const at = (step: number) => ({ payload: { ...emptyDraftPayload, step } });

    // Deleted through the repository, which keeps only the step marker.
    const deletedId = new ObjectId().toHexString();
    await native.drafts.create({ id: deletedId, userId: seller.id, payload: at(2).payload, lastSaveKey: crypto.randomUUID() }, daysAgo(3));
    expect(await native.drafts.remove(deletedId, seller.id, 1, daysAgo(1))).toEqual({ count: 1 });

    await draft(20, 18, { ...at(3), publishedListingId: new ObjectId() });
    await draft(20, 6, at(1));
    const resumed = await draft(20, 7, at(2));
    await draft(20, 12, at(0));
    // Deleted before step markers existed: the empty payload's step 0 is not
    // where the seller stopped.
    await draft(20, 15, { ...at(0), deletedAt: daysAgo(15) });
    await draft(40, 40, at(1));
    // Malformed markers stay out, as they do from owner reads.
    const { insertedId } = await draft(20, 20, at(1));
    await drafts.updateOne({ _id: insertedId }, { $unset: { deletedAt: "" } });
    await draft(20, 20, { ...at(1), publishedListingId: "listing" });

    const groups = (await analytics(30)).drafts;
    expect(groups).toHaveLength(6);
    expect(groups).toEqual(expect.arrayContaining([
      { state: "submitted", step: 3, count: 1 },
      { state: "inProgress", step: 1, count: 1 },
      { state: "idle", step: 2, count: 1 },
      { state: "idle", step: 0, count: 1 },
      { state: "deleted", step: 2, count: 1 },
      { state: "deleted", step: null, count: 1 },
    ]));
    expect((await analytics(null)).drafts).toEqual(expect.arrayContaining([{ state: "idle", step: 1, count: 1 }]));

    // A saved change moves the same Draft out of the idle group.
    const id = resumed.insertedId.toHexString();
    expect(await native.drafts.save(id, seller.id, 1, { ...at(3), lastSaveKey: crypto.randomUUID() }, now))
      .toEqual({ count: 1 });
    const afterSave = (await analytics(30)).drafts;
    expect(afterSave).not.toContainEqual({ state: "idle", step: 2, count: 1 });
    expect(afterSave).toContainEqual({ state: "inProgress", step: 3, count: 1 });
    expect(afterSave.reduce((total, row) => total + row.count, 0)).toBe(6);
  });
});
