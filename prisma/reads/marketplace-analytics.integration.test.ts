import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Long, ObjectId, type Document } from "mongodb";
import ConnectionString from "mongodb-connection-string-url";
import { createDatabaseV8, type DatabaseV8 } from "../v8/client";
import { createReadRepositories } from "./repositories";
import { createNativeRepositories } from "../native/repositories";
import { ensureNativeIndexes } from "../native/indexes.mjs";
import { analyticsWindow, emptyHandoffs } from "@/domain/marketplace-analytics";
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

  it("counts each Handoff once by Auction end, even after later declarations and reports", async () => {
    const userId = new ObjectId();
    const highestBidderId = new ObjectId();
    const start = new Date("2026-01-02T00:00:00Z");
    const february = new Date("2026-02-01T00:00:00Z");
    const sold = { status: "ENDED", result: "SOLD", userId, highestBidderId, auctionEndsAt: start };
    const categories = ["paymentReversal", "paymentReversal", "buyerNonpayment", "other"];
    const listings = Array.from({ length: 100 }, (_, i) => ({
      ...sold, _id: new ObjectId(),
      ...(i >= 80 && { result: "RESERVE_NOT_MET" }),
      ...(i < 4 && { handoffFailedAt: i === 0 ? february : start, handoffFailureCategory: categories[i] }),
      ...(i === 4 && {
        paymentBuyerConfirmedAt: start, paymentSellerConfirmedAt: start,
        paperworkBuyerConfirmedAt: start, paperworkSellerConfirmedAt: start,
        pickupBuyerConfirmedAt: start, pickupSellerConfirmedAt: start,
      }),
    }));
    await connection.database.collection("Listing").insertMany(listings);
    await auction({ ...sold, auctionEndsAt: new Date(start.getTime() - 1) });
    await connection.database.collection("ProblemReport").insertMany([
      { listingId: listings[0]._id, number: 1, status: "resolved", category: "other" },
      { listingId: listings[0]._id, number: 2, status: "open" },
      { listingId: listings[5]._id, number: 1, status: "resolved" },
    ]);

    const marketplace = createReadRepositories(connection).marketplace;
    const january = await marketplace.analytics(analyticsWindow(30, february));
    expect(january.auctions).toMatchObject({ ended: 100, sold: 80 });
    expect(january.handoffs).toMatchObject({ total: 80, completed: 1, reported: 2, stalled: 0, timed: 0, medianCompletionMs: null });
    expect(january.handoffs.failures).toHaveLength(3);
    expect(january.handoffs.failures).toEqual(expect.arrayContaining([
      { category: "paymentReversal", count: 2 },
      { category: "buyerNonpayment", count: 1 },
      { category: "other", count: 1 },
    ]));

    await auction({ ...sold, auctionEndsAt: february, highestBidderId: null });
    await auction({ ...sold, auctionEndsAt: february, highestBidderId: userId });
    const next = await marketplace.analytics(analyticsWindow(30, new Date("2026-03-03T00:00:00Z")));
    expect(next.auctions).toMatchObject({ ended: 2, sold: 2 });
    expect(next.handoffs).toEqual(emptyHandoffs);
  });

  it("times the current sixth Confirmation from Finalization, excluding reopened and Failed handoffs", async () => {
    const sold = {
      status: "ENDED", result: "SOLD", userId: new ObjectId(), highestBidderId: new ObjectId(),
      auctionEndsAt: daysAgo(12), finalizedAt: daysAgo(10), updatedAt: now,
      paymentBuyerConfirmedAt: daysAgo(9), paymentSellerConfirmedAt: daysAgo(9),
      paperworkBuyerConfirmedAt: daysAgo(9), paperworkSellerConfirmedAt: daysAgo(9),
      pickupBuyerConfirmedAt: daysAgo(9), pickupSellerConfirmedAt: daysAgo(9),
    };
    await auction({ ...sold, paymentSellerConfirmedAt: daysAgo(7) });
    await auction({ ...sold, pickupBuyerConfirmedAt: daysAgo(3) });
    await auction({ ...sold, handoffFailedAt: now, handoffFailureCategory: "other" });
    await auction({ ...sold, paperworkSellerConfirmedAt: null, completionReminderDueAt: daysAgo(-3) });
    await auction({ ...sold, finalizedAt: null });
    await auction({ ...sold, auctionEndsAt: daysAgo(35) });
    expect((await analytics(30)).handoffs).toMatchObject({
      total: 5, completed: 3, stalled: 0, timed: 2, medianCompletionMs: 5 * 86_400_000,
      failures: [{ category: "other", count: 1 }],
    });
    await auction(sold);
    expect((await analytics(30)).handoffs).toMatchObject({ completed: 4, timed: 3, medianCompletionMs: 3 * 86_400_000 });
  });

  it("counts each stalled Handoff once and every outstanding step before and after reminder delivery", async () => {
    const sold = {
      status: "ENDED", result: "SOLD", userId: new ObjectId(), highestBidderId: new ObjectId(),
      auctionEndsAt: daysAgo(7), completionReminderDueAt: now,
      paymentBuyerConfirmedAt: daysAgo(3), paymentSellerConfirmedAt: daysAgo(3),
      paperworkSellerConfirmedAt: daysAgo(3),
    };
    await auction(sold);
    await auction({ ...sold, completionReminderDueAt: null, completionReminderClaimedFor: daysAgo(1),
      paymentSellerConfirmedAt: null, pickupBuyerConfirmedAt: daysAgo(4), pickupSellerConfirmedAt: daysAgo(4) });
    await auction({ ...sold, completionReminderDueAt: new Date(now.getTime() + 1) });
    await auction({ ...sold, handoffFailedAt: now, handoffFailureCategory: "other" });
    await auction({ ...sold, paperworkBuyerConfirmedAt: now, pickupBuyerConfirmedAt: now, pickupSellerConfirmedAt: now });
    expect((await analytics(30)).handoffs).toMatchObject({
      total: 5, stalled: 2, outstanding: { payment: 1, paperwork: 2, pickup: 1 },
    });
  });

  it("reports zeros for a marketplace without Results", async () => {
    expect(await analytics(30)).toEqual({
      auctions: { ended: 0, sold: 0, withBids: 0, bids: 0, distinctBidders: 0, bidderEntries: 0 },
      drafts: [], handoffs: emptyHandoffs,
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
