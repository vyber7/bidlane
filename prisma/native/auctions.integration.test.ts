import { agreements } from "../../domain/account/marketplace-registration";
import { POST as countdown } from "@/app/api/auction-open/route";
import { decideSanction } from "@/server/listing/sanctions";
import { setSavedSearch } from "@/server/engagement/saved-searches";
import { reviewListing } from "@/server/listing/listing-review";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Long, ObjectId } from "mongodb";
import ConnectionString from "mongodb-connection-string-url";
import { createDatabaseV8, type DatabaseV8 } from "../v8/client";
import {
  createNativeRepositories,
  type NativeRepositories,
} from "./repositories";
import { ensureNativeIndexes } from "./indexes.mjs";
import type { AuthUser } from "./auth";
import { commandTransactionLimits } from "@/server/platform/command-transaction";
import { makeListing } from "@/app/test/auction-fixtures";

const state = vi.hoisted(() => ({
  connection: undefined as DatabaseV8 | undefined,
  trigger: vi.fn(),
  log: vi.fn(),
}));
vi.mock("@/server/platform/prismadb-v8", () => ({
  getDatabaseV8: () => {
    if (!state.connection)
      throw new Error("Local auction database is not initialized");
    return state.connection;
  },
}));
vi.mock("@/server/platform/logger", () => ({
  logger: { error: state.log, warn: state.log },
}));

import {
  placeBid,
  startAuction,
  type BidOutcome,
} from "@/server/auction/auction-commands";
import { POST as retryFinalization } from "@/app/api/auction-finalize/route";
import {
  finalizeAuction,
  finalizeExpiredAuctions,
} from "@/server/auction/auction-finalization";
import { openScheduledAuction, openScheduledAuctions } from "@/server/auction/auction-schedule";
import { confirmCompletion, queueCompletionReminders } from "@/server/listing/listing-completion";
import { updateProblemReport } from "@/server/listing/problem-reports";
import { queueEndingSoonReminders } from "@/server/auction/ending-soon-reminders";
import * as provider from "@/server/platform/native-repositories";
import { withNativeTransaction } from "@/server/platform/native-repositories";
import { outbidNotifications } from "@/domain/notifications/notifications";
import { saveNotifications } from "@/server/notifications/notifications";
import { sendNotificationEmails } from "@/server/notifications/notification-email-delivery";
import { EmailProviderError } from "@/server/email/email";
import { installFakeEmail } from "@/server/email/testing";
import { installServerTransport } from "@/server/realtime/server";

// Real-time updates reach the spy through the event channel's transport,
// with the same wire arguments Pusher receives.
installServerTransport({
  send: (channel, event, payload) => state.trigger(channel.name, event, payload),
  authorize: () => ({}),
});

const request = (body: unknown, key = "bid-request-00000001") =>
  new Request("http://localhost/api/auction", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Idempotency-Key": key },
  });
const url = process.env.NATIVE_TEST_DATABASE_URL;
describe.skipIf(!url)(
  "native auction transactions on a local MongoDB replica set",
  () => {
    let connection: DatabaseV8;
    let repositories: NativeRepositories;
    let seller: AuthUser, buyer: AuthUser, other: AuthUser;

    beforeAll(async () => {
      const parsed = new ConnectionString(url!);
      if (
        parsed.hosts.length !== 1 ||
        !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) ||
        !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)
      )
        throw new Error(
          "Auction integration tests require a loopback bidlane_test_native_ database",
        );
      parsed.pathname += "_auctions";
      const localUrl = parsed.toString();
      connection = createDatabaseV8(localUrl);
      state.connection = connection;
      await connection.mongoClient.connect();
      // The guarded local database is disposable, including stale indexes or
      // validators left by a previously interrupted integration run.
      await connection.database.dropDatabase();
      await ensureNativeIndexes(connection.database);
      repositories = createNativeRepositories(connection.database);
    }, 30_000);
    beforeEach(async () => {
      vi.clearAllMocks();
      for (const collection of await connection.database
        .listCollections()
        .toArray())
        await connection.database.collection(collection.name).deleteMany({});
      vi.stubEnv("NEXTAUTH_SECRET", "local-auction-transaction-test-secret");
      state.trigger.mockResolvedValue(undefined);
      seller = await repositories.users.create({
        name: "Seller",
        email: "seller@example.com",
        emailVerified: new Date(),
      });
      buyer = await repositories.users.create({
        name: "Buyer",
        email: "buyer@example.com",
        emailVerified: new Date(),
      });
      other = await repositories.users.create({
        name: "Other",
        email: "other@example.com",
        emailVerified: new Date(),
      });
      const now = new Date();
      await connection.database.collection<import("./marketplace-registration").Registration>("MarketplaceRegistration").insertMany(
        [buyer, other].map(({ id }) => ({
          revision: crypto.randomUUID(),
          _id: id, legalName: "Private Buyer", phone: "+12025550123", phoneVerifiedAt: now,
          bidderAgreementVersion: agreements.bidder.version, bidderAcceptedAt: now,
        })),
      );
    });
    afterEach(() => vi.unstubAllEnvs());
    afterAll(async () => {
      if (connection) {
        await connection.database.dropDatabase();
        await connection.close();
        state.connection = undefined;
      }
    }, 30_000);

    async function seed(overrides: Parameters<typeof makeListing>[0] = {}) {
      const now = new Date();
      const listing = makeListing({
        id: new ObjectId().toHexString(),
        userId: seller.id,
        startingBid: 1000,
        bidIncrement: 100,
        reservePrice: 1000,
        auctionStartsAt: new Date(now.getTime() - 3600000),
        auctionEndsAt: new Date(now.getTime() + 3600000),
        ...overrides,
      });
      const { id, ...fields } = listing;
      await connection.database.collection("Listing").insertOne({
        ...fields,
        _id: new ObjectId(id),
        userId: new ObjectId(listing.userId),
        year: Long.fromNumber(listing.year),
        miles: Long.fromNumber(listing.miles),
        views: Long.fromNumber(listing.views),
        reviewRevision:
          listing.reviewRevision == null
            ? null
            : Long.fromNumber(listing.reviewRevision),
        startingBid:
          listing.startingBid == null
            ? null
            : Long.fromNumber(listing.startingBid),
        currentBid:
          listing.currentBid == null
            ? null
            : Long.fromNumber(listing.currentBid),
        bidIncrement:
          listing.bidIncrement == null
            ? null
            : Long.fromNumber(listing.bidIncrement),
        reservePrice:
          listing.reservePrice == null
            ? null
            : Long.fromNumber(listing.reservePrice),
        highestBidderId: listing.highestBidderId
          ? new ObjectId(listing.highestBidderId)
          : null,
        biddersIds: listing.biddersIds.map((id) => new ObjectId(id)),
        watchersIds: listing.watchersIds.map((id) => new ObjectId(id)),
        seenIds: [],
        commentsIds: [],
        commenterIds: [],
      });
      return listing;
    }
    function bid(
      user: AuthUser,
      listingId: string,
      amount = 1000,
      key = "bid-request-00000001",
    ) {
      return placeBid({ bidder: user, listingId, amount, key });
    }
    function accepted(outcome: BidOutcome) {
      if (!outcome.ok) throw new Error(`Bid rejected: ${outcome.reason}`);
      return outcome.response;
    }
    function start(listingId: string) {
      return startAuction({
        sellerId: seller.id,
        listingId,
        startingBid: 1000,
        bidIncrement: 100,
        endsAt: new Date(Date.now() + 3600000),
      });
    }
    async function rejectWrites(
      collection: string,
      operation: () => Promise<void>,
    ) {
      await connection.database.command({
        collMod: collection,
        validator: { $expr: { $eq: [1, 0] } },
        validationLevel: "strict",
        validationAction: "error",
      });
      try {
        await operation();
      } finally {
        await connection.database.command({
          collMod: collection,
          validator: {},
        });
      }
    }

    it("commits the bid, both relation arrays, response snapshot and email notification with legacy BSON types", async () => {
      const listing = await seed({
        currentBid: 900,
        highestBidderId: other.id,
        biddersIds: [other.id],
      });
      state.trigger.mockImplementation(
        async (_channel: string, event: string, payload: { id?: string }) => {
          if (event === "new-bid")
            expect(
              await connection.database
                .collection("Bid")
                .findOne({ _id: new ObjectId(payload.id) }),
            ).not.toBeNull();
        },
      );
      const body = accepted(await bid(buyer, listing.id));
      expect(Object.keys(body.bid).sort()).toEqual([
        "amount",
        "createdAt",
        "id",
        "isReserveMet",
        "listingId",
        "user",
        "userId",
      ]);
      expect(body.bid.isReserveMet).toBe(true);
      expect(state.trigger).toHaveBeenCalledWith(`listing-${listing.id}`, "new-bid", body.bid);
      expect(body.bid.user).toEqual({ name: "Buyer" });
      const raw = await connection.database
        .collection("Listing")
        .findOne({ _id: new ObjectId(listing.id) }, { promoteLongs: false });
      expect(Long.isLong(raw?.currentBid)).toBe(true);
      expect(raw?.currentBid.toNumber()).toBe(1000);
      expect(raw?.highestBidderId).toEqual(new ObjectId(buyer.id));
      expect(raw?.biddersIds).toEqual([
        new ObjectId(other.id),
        new ObjectId(buyer.id),
      ]);
      expect(raw?.updatedAt).toEqual(new Date(body.bid.createdAt));
      expect(
        await connection.database
          .collection("User")
          .findOne({ _id: new ObjectId(buyer.id) }, { promoteLongs: false }),
      ).toMatchObject({ BidOnListIds: [new ObjectId(listing.id)] });
      expect(
        await connection.database
          .collection("Bid")
          .findOne({ _id: new ObjectId(body.bid.id) }, { promoteLongs: false }),
      ).toMatchObject({
        amount: Long.fromNumber(1000),
        listingId: new ObjectId(listing.id),
        userId: new ObjectId(buyer.id),
      });
      expect(
        await connection.database
          .collection("BidSubmission")
          .findOne(
            { userId: new ObjectId(buyer.id), key: "bid-request-00000001" },
            { promoteLongs: false },
          ),
      ).toMatchObject({ amount: Long.fromNumber(1000), response: body });
      const notification = await connection.database
        .collection("Notification")
        .findOne(
          { userId: new ObjectId(other.id), eventKey: `outbid:${body.bid.id}` },
          { promoteLongs: false },
        );
      expect(notification).toMatchObject({
        readAt: null,
        emailListingId: new ObjectId(listing.id),
        emailStatus: "PENDING",
        emailAttempts: Long.ZERO,
        emailLockedUntil: null,
        emailPayload: null,
      });
      expect(notification?.emailNextAttemptAt).toBeInstanceOf(Date);
    });

    it.each(["null", "missing"])(
      "accepts a first bid with a %s current price and extends a last-minute deadline",
      async (kind) => {
        const listing = await seed({
          auctionEndsAt: new Date(Date.now() + 30000),
        });
        if (kind === "missing")
          await connection.database
            .collection("Listing")
            .updateOne(
              { _id: new ObjectId(listing.id) },
              { $unset: { currentBid: "" } },
            );
        const body = accepted(await bid(buyer, listing.id));
        expect(
          new Date(body.auctionEndsAt).getTime() -
            new Date(body.bid.createdAt).getTime(),
        ).toBe(120000);
        expect(state.trigger).toHaveBeenCalledWith(
          `listing-${listing.id}`,
          "new-end-time",
          { newEndTime: body.auctionEndsAt },
        );
      },
    );

    it("accepts one concurrent same-key request and replays its exact result without repeat events", async () => {
      const listing = await seed({
        currentBid: 900,
        highestBidderId: other.id,
      });
      const outcomes = await Promise.all([
        bid(buyer, listing.id),
        bid(buyer, listing.id),
      ]);
      expect(outcomes.map((item) => item.ok && item.replayed).sort()).toEqual([
        false,
        true,
      ]);
      const bodies = outcomes.map(accepted);
      expect(bodies[0]).toEqual(bodies[1]);
      // A request is admitted at most once, however many times its
      // transaction retries before it reads the committed winner.
      const buckets = await connection.database
        .collection("AbuseQuota")
        .find({})
        .toArray();
      expect(buckets).toHaveLength(2);
      expect(buckets.every((item) => item.count <= 2)).toBe(true);
      expect(await connection.database.collection("Bid").countDocuments()).toBe(
        1,
      );
      expect(
        await connection.database.collection("BidSubmission").countDocuments(),
      ).toBe(1);
      expect(
        await connection.database.collection("Notification").countDocuments(),
      ).toBe(1);
      expect(
        state.trigger.mock.calls.filter(([, event]) => event === "new-bid"),
      ).toHaveLength(1);
      await connection.database
        .collection("Listing")
        .updateOne(
          { _id: new ObjectId(listing.id) },
          { $set: { status: "ENDED" } },
        );
      const broadcasts = state.trigger.mock.calls.length;
      const replay = await bid({ ...buyer, emailVerified: null }, listing.id);
      expect(replay).toEqual({ ok: true, replayed: true, response: bodies[0] });
      expect(state.trigger).toHaveBeenCalledTimes(broadcasts);
      expect(await bid(buyer, listing.id, 1100)).toEqual({
        ok: false,
        reason: "key-reused",
      });
    });

    it("permits only one of two equal competing bids and retains the correct leader and arrays", async () => {
      const listing = await seed();
      const outcomes = await Promise.all([
        bid(buyer, listing.id),
        bid(other, listing.id),
      ]);
      const winners = outcomes.filter((item) => item.ok).map(accepted);
      expect(winners).toHaveLength(1);
      expect(
        outcomes.filter(
          (item) =>
            !item.ok &&
            ["below-minimum", "outpaced", "busy"].includes(item.reason),
        ),
      ).toHaveLength(1);
      const [winner] = winners;
      const current = await connection.database
        .collection("Listing")
        .findOne({ _id: new ObjectId(listing.id) }, { promoteLongs: false });
      expect(current).toMatchObject({
        currentBid: Long.fromNumber(1000),
        highestBidderId: new ObjectId(winner.bid.userId),
        biddersIds: [new ObjectId(winner.bid.userId)],
      });
      expect(await connection.database.collection("Bid").countDocuments()).toBe(
        1,
      );
      expect(
        await connection.database.collection("BidSubmission").countDocuments(),
      ).toBe(1);
    });

    it("keeps higher bids ordered under contention and never loses the final highest bid", async () => {
      const listing = await seed();
      const outcomes = await Promise.all([
        bid(buyer, listing.id, 1000),
        bid(other, listing.id, 1100),
      ]);
      const winners = outcomes.filter((item) => item.ok);
      expect(winners.length).toBeGreaterThan(0);
      expect(
        await connection.database
          .collection("Listing")
          .findOne({ _id: new ObjectId(listing.id) }, { promoteLongs: false }),
      ).toMatchObject({
        currentBid: Long.fromNumber(1100),
        highestBidderId: new ObjectId(other.id),
      });
      expect(await connection.database.collection("Bid").countDocuments()).toBe(
        winners.length,
      );
      expect(
        await connection.database.collection("BidSubmission").countDocuments(),
      ).toBe(winners.length);
    });

    it.each([
      ["the bidder's own listing", () => ({ userId: buyer.id }), { reason: "own-listing" }],
      ["an upcoming auction", () => ({ status: "UPCOMING" as const }), { reason: "not-open" }],
      ["an auction that has not started", () => ({ auctionStartsAt: new Date(Date.now() + 60000) }), { reason: "not-open" }],
      ["an auction past its deadline", () => ({ auctionEndsAt: new Date(Date.now() - 1000) }), { reason: "not-open" }],
      ["an unconfigured auction", () => ({ bidIncrement: null }), { reason: "unconfigured" }],
      ["a bid under the next increment", () => ({ currentBid: 1500, highestBidderId: other.id }), { reason: "below-minimum", minimumBid: 1600 }],
    ] as const)(
      "rejects a bid on %s without writing or reserving its key",
      async (_scenario, overrides, rejection) => {
        const listing = await seed(overrides());
        expect(await bid(buyer, listing.id, 1000)).toEqual({ ok: false, ...rejection });
        for (const name of ["Bid", "BidSubmission", "Notification"])
          expect(await connection.database.collection(name).countDocuments()).toBe(0);
        expect(state.trigger).not.toHaveBeenCalled();
        if (rejection.reason === "below-minimum")
          expect((await bid(buyer, listing.id, 1600)).ok).toBe(true);
      },
    );

    it("blocks an email-only bidder before opening a due Auction or extending a late one", async () => {
      await connection.database.collection("MarketplaceRegistration").deleteMany({});
      const now = new Date(), startsAt = new Date(+now + 60000), endsAt = new Date(+now + 120000);
      const upcoming = await seed({ status: "UPCOMING", reviewStatus: "APPROVED" });
      const live = await seed({ auctionEndsAt: endsAt });
      await startAuction({ sellerId: seller.id, listingId: upcoming.id, startingBid: 1000, bidIncrement: 100, startsAt, endsAt }, now);
      state.trigger.mockClear();
      for (const listing of [upcoming, live]) {
        expect(await placeBid({ bidder: buyer, listingId: listing.id, amount: 1000, key: "not-registered-0001" }, () => startsAt))
          .toEqual({ ok: false, reason: "registration-required" });
      }
      expect(await repositories.auctions.find(upcoming.id)).toMatchObject({ status: "UPCOMING" });
      expect(await repositories.auctions.find(live.id)).toMatchObject({ auctionEndsAt: endsAt, currentBid: null });
      expect(state.trigger).not.toHaveBeenCalled();
    });

    it("keeps the original response after a phone change without charging quota or leaking private details", async () => {
      const listing = await seed();
      const first = accepted(await bid(buyer, listing.id));
      const registration = await repositories.marketplaceRegistrations.find(buyer.id);
      await repositories.marketplaceRegistrations.saveDetails(buyer.id, registration!.revision, "Private Buyer", "+12025550124");
      const quotas = () => connection.database.collection("AbuseQuota").find().sort({ _id: 1 }).toArray();
      const before = await quotas();
      expect(await bid(buyer, listing.id)).toEqual({ ok: true, replayed: true, response: first });
      expect(await quotas()).toEqual(before);
      expect(await bid(buyer, listing.id, 1100)).toMatchObject({ reason: "key-reused" });
      expect(await bid(buyer, listing.id, 1100, "new-bid-after-change")).toMatchObject({ reason: "registration-required" });
      expect(JSON.stringify([first, state.trigger.mock.calls])).not.toMatch(/Private Buyer|1202555012/);
    });

    it("lets a registered buyer bid with outdated seller terms when Twilio is unavailable", async () => {
      vi.stubEnv("TWILIO_AUTH_TOKEN", "");
      await connection.database.collection<import("./marketplace-registration").Registration>("MarketplaceRegistration").updateOne(
        { _id: buyer.id }, { $set: { sellerAgreementVersion: "old", sellerAcceptedAt: new Date() } },
      );
      const listing = await seed();
      const result = await bid(buyer, listing.id);
      expect(result).toMatchObject({ ok: true, replayed: false });
      expect(JSON.stringify([result, state.trigger.mock.calls])).not.toMatch(/Private Buyer|1202555012|(bidder|seller)AgreementVersion|(bidder|seller)AcceptedAt/);
    });

    it("requires renewed acceptance for the current agreement and enforces the preview cutover", async () => {
      const listing = await seed();
      await connection.database.collection("MarketplaceRegistration").updateMany({}, { $set: { bidderAgreementVersion: "old" } });
      expect(await bid(buyer, listing.id)).toMatchObject({ reason: "registration-required" });
      vi.stubEnv("BIDDER_REGISTRATION_MODE", "preview");
      expect(await bid(buyer, listing.id)).toMatchObject({ ok: true });
      vi.stubEnv("BIDDER_REGISTRATION_MODE", "enforce");
      expect(await bid(other, listing.id, 1100)).toMatchObject({ reason: "registration-required" });
    });

    it("rejects an unverified bidder before charging the bid quota", async () => {
      const listing = await seed();
      expect(await bid({ ...buyer, emailVerified: null }, listing.id)).toEqual({
        ok: false,
        reason: "unverified",
      });
      expect(
        await connection.database.collection("AbuseQuota").countDocuments(),
      ).toBe(0);
    });

    it("loses the optimistic claim to a bid committed after the auction was read", async () => {
      const listing = await seed();
      const stale = (await repositories.auctions.find(listing.id))!;
      expect((await bid(other, listing.id, 1000)).ok).toBe(true);
      const bidTime = new Date();
      expect(
        await withNativeTransaction(
          (tx) =>
            tx.auctions.claimBid(
              stale,
              { amount: 1000, userId: buyer.id, auctionEndsAt: stale.auctionEndsAt! },
              bidTime,
            ),
          commandTransactionLimits,
        ),
      ).toEqual({ count: 0 });
      expect(
        await connection.database
          .collection("Listing")
          .findOne({ _id: new ObjectId(listing.id) }),
      ).toMatchObject({ highestBidderId: new ObjectId(other.id) });
    });

    it.each(["Notification", "BidSubmission"])(
      "rolls back every bid effect when the %s write fails",
      async (collection) => {
        const listing = await seed({
          currentBid: 900,
          highestBidderId: other.id,
        });
        await rejectWrites(collection, async () => {
          await expect(bid(buyer, listing.id)).rejects.toMatchObject({
            code: 121,
          });
          expect(
            await connection.database
              .collection("Listing")
              .findOne(
                { _id: new ObjectId(listing.id) },
                { promoteLongs: false },
              ),
          ).toMatchObject({
            currentBid: Long.fromNumber(900),
            highestBidderId: new ObjectId(other.id),
            biddersIds: [],
            updatedAt: listing.updatedAt,
          });
          expect(
            await connection.database
              .collection("User")
              .findOne(
                { _id: new ObjectId(buyer.id) },
                { promoteLongs: false },
              ),
          ).toMatchObject({ BidOnListIds: [] });
          for (const name of ["Bid", "BidSubmission", "Notification"])
            expect(
              await connection.database.collection(name).countDocuments(),
            ).toBe(0);
          expect(state.trigger).not.toHaveBeenCalled();
          // Quota attempts deliberately survive a rejected transaction.
          const buckets = await connection.database
            .collection("AbuseQuota")
            .find({})
            .toArray();
          expect(buckets).toHaveLength(2);
          expect(buckets.every((item) => item.count === 1)).toBe(true);
        });
        expect((await bid(buyer, listing.id)).ok).toBe(true);
      },
    );

    /** Holds a write on the Listing in another open transaction while `run` executes. */
    async function whileListingLocked<T>(listingId: string, run: () => Promise<T>): Promise<T> {
      const session = connection.mongoClient.startSession();
      try {
        session.startTransaction();
        await connection.database
          .collection("Listing")
          .updateOne({ _id: new ObjectId(listingId) }, { $set: { lockedBy: "competitor" } }, { session });
        return await run();
      } finally {
        await session.abortTransaction().catch(() => {});
        await session.endSession();
      }
    }

    it("answers a contended bid as busy, commits nothing and sends no Real-time update", async () => {
      const listing = await seed({ currentBid: 900, highestBidderId: other.id });
      expect(await whileListingLocked(listing.id, () => bid(buyer, listing.id))).toEqual({
        ok: false,
        reason: "busy",
      });
      for (const name of ["Bid", "BidSubmission", "Notification"])
        expect(await connection.database.collection(name).countDocuments()).toBe(0);
      expect(state.trigger).not.toHaveBeenCalled();
      // The same request key is still free once the competitor is gone.
      expect((await bid(buyer, listing.id)).ok).toBe(true);
    });

    it("rolls back a bid refused after claiming the auction and sends no Real-time update", async () => {
      const listing = await seed({ currentBid: 900, highestBidderId: other.id });
      const original = provider.withNativeTransaction;
      // The claim lands, then the command refuses as if another bid had won.
      const spy = vi.spyOn(provider, "withNativeTransaction").mockImplementation((operation, options) =>
        original(async (tx) => {
          const claimBid = tx.auctions.claimBid.bind(tx.auctions);
          tx.auctions.claimBid = async (...args) => {
            await claimBid(...args);
            return { count: 0 };
          };
          return operation(tx);
        }, options),
      );
      try {
        expect(await bid(buyer, listing.id)).toEqual({ ok: false, reason: "outpaced" });
      } finally {
        spy.mockRestore();
      }
      expect(
        await connection.database
          .collection("Listing")
          .findOne({ _id: new ObjectId(listing.id) }, { promoteLongs: false }),
      ).toMatchObject({
        currentBid: Long.fromNumber(900),
        highestBidderId: new ObjectId(other.id),
        updatedAt: listing.updatedAt,
      });
      for (const name of ["Bid", "BidSubmission", "Notification"])
        expect(await connection.database.collection(name).countDocuments()).toBe(0);
      expect(state.trigger).not.toHaveBeenCalled();
    });

    it("sends a bid's Real-time updates and Notification changes only once the bid is committed", async () => {
      const listing = await seed({ currentBid: 900, highestBidderId: other.id });
      const seen: Record<string, number> = {};
      state.trigger.mockImplementation(async (_channel: string, event: string) => {
        // Read through a separate connection view: only committed data is visible.
        seen[event] = await connection.database.collection("Notification").countDocuments();
        seen[`${event}:bids`] = await connection.database.collection("Bid").countDocuments();
      });
      expect((await bid(buyer, listing.id)).ok).toBe(true);
      expect(seen).toMatchObject({ "new-bid": 1, "new-bid:bids": 1 });
      expect(Object.keys(seen).some((event) => event.startsWith("notification"))).toBe(true);
      for (const [event, count] of Object.entries(seen)) expect(count, event).toBe(1);
    });

    it("replays a historical BSON request snapshot without touching a closed auction", async () => {
      const listing = await seed({ status: "ENDED" });
      const response = {
        bid: {
          id: new ObjectId().toHexString(),
          amount: 1000,
          listingId: listing.id,
          userId: buyer.id,
          user: { name: "Historical name" },
          createdAt: new Date().toISOString(),
        },
        currentBid: 1000,
        auctionEndsAt: listing.auctionEndsAt!.toISOString(),
      };
      await connection.database
        .collection("BidSubmission")
        .insertOne({
          _id: new ObjectId(),
          userId: new ObjectId(buyer.id),
          key: "bid-request-00000001",
          listingId: new ObjectId(listing.id),
          amount: Long.fromNumber(1000),
          response,
          createdAt: new Date(),
        });
      expect(await bid(buyer, listing.id)).toEqual({
        ok: true,
        replayed: true,
        response,
      });
      expect(await connection.database.collection("Bid").countDocuments()).toBe(
        0,
      );
      expect(
        await connection.database.collection("AbuseQuota").countDocuments(),
      ).toBe(0);
      expect(state.trigger).not.toHaveBeenCalled();
    });

    it("notifies each matching buyer once on Approval, even after another Review", async () => {
      const listing = await seed({ status: "UPCOMING", reviewStatus: "PENDING" });
      const admin = { id: new ObjectId().toHexString(), name: "Reviewer", role: "ADMIN" };
      const review = (revision: number, decision: "APPROVED" | "CHANGES_REQUESTED") =>
        reviewListing(admin, listing.id, { revision, decision, reason: decision === "APPROVED" ? "" : "Private feedback" });
      const search = { query: "Porsche", noReserve: false };
      await setSavedSearch(seller.id, search, true);
      await setSavedSearch(other.id, { ...search, noReserve: true }, true);
      await Promise.all([search, { query: "new york", noReserve: false }].map(entry => setSavedSearch(buyer.id, entry, true)));
      expect(await repositories.savedSearches.list(buyer.id)).toHaveLength(2);
      await repositories.users.updatePreferences(buyer.id, { savedSearchEmailsEnabled: true });
      await repositories.users.updatePreferences(seller.id, { reviewEmailsEnabled: false });
      expect(await review(0, "CHANGES_REQUESTED")).toMatchObject({ ok: true });
      expect(await repositories.notifications.count(buyer.id)).toBe(0);
      expect(await review(1, "APPROVED")).toMatchObject({ ok: true });
      const matches = await repositories.notifications.list(buyer.id, true, null);
      expect(matches).toEqual([expect.objectContaining({ kind: "search", href: `/listing/${listing.id}` })]);
      expect(await repositories.notifications.count(other.id)).toBe(0);
      expect((await repositories.notifications.list(seller.id, true, null)).every(n => n.kind === "review")).toBe(true);
      const email = installFakeEmail();
      vi.stubEnv("NEXTAUTH_URL", "https://bidlane.example");
      try {
        expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
        expect(email.sent[0].message).toMatchObject({ to: [buyer.email], subject: "New saved search match — 2020 Porsche 911" });
        await repositories.notifications.markRead(buyer.id, { ids: [matches[0].id] }, new Date());
        await review(2, "CHANGES_REQUESTED");
        expect(await review(3, "APPROVED")).toMatchObject({ ok: true });
        expect(await repositories.notifications.count(buyer.id)).toBe(1);
        expect(await repositories.notifications.unreadCount(buyer.id)).toBe(0);
        expect(await sendNotificationEmails()).toMatchObject({ sent: 0 });
      } finally {
        email.uninstall();
      }
    });

    it("keeps No Reserve matches in the inbox but skips email after the last matching search is removed", async () => {
      const listing = await seed({ status: "UPCOMING", reviewStatus: "PENDING", reservePrice: null });
      const admin = { id: new ObjectId().toHexString(), name: "Reviewer", role: "ADMIN" };
      const search = { query: "", noReserve: true };
      await setSavedSearch(buyer.id, search, true);
      await setSavedSearch(other.id, search, true);
      await repositories.users.updatePreferences(buyer.id, { savedSearchEmailsEnabled: true });
      await repositories.users.updatePreferences(seller.id, { reviewEmailsEnabled: false });
      expect(await reviewListing(admin, listing.id, { revision: 0, decision: "APPROVED", reason: "" })).toMatchObject({ ok: true });
      expect(await setSavedSearch(buyer.id, search, false)).toEqual({ ok: true, searches: [] });
      expect(await repositories.savedSearches.list(buyer.id)).toEqual([]);
      expect(await repositories.savedSearches.list(other.id)).toEqual([search]);
      const email = installFakeEmail();
      vi.stubEnv("NEXTAUTH_URL", "https://bidlane.example");
      try {
        expect(await sendNotificationEmails()).toMatchObject({ sent: 0 });
        expect(email.attempted).toEqual([]);
        const matches = await connection.database.collection("Notification").find({ kind: "search" }).toArray();
        expect(matches).toHaveLength(2);
        expect(matches.find(n => n.userId.toHexString() === buyer.id)).toMatchObject({ emailStatus: "SKIPPED", emailLastError: "alert_no_longer_relevant" });
        expect(matches.find(n => n.userId.toHexString() === other.id)).toMatchObject({ emailStatus: null });
      } finally {
        email.uninstall();
      }
    });

    it("approves and notifies a matching buyer whose Saved search Email preference is corrupt, without queuing an email", async () => {
      const listing = await seed({ status: "UPCOMING", reviewStatus: "PENDING" });
      const admin = { id: new ObjectId().toHexString(), name: "Reviewer", role: "ADMIN" };
      await setSavedSearch(buyer.id, { query: "Porsche", noReserve: false }, true);
      await connection.database.collection("User").updateOne(
        { _id: new ObjectId(buyer.id) },
        { $set: { savedSearchEmailsEnabled: "yes" } },
      );
      expect(await reviewListing(admin, listing.id, { revision: 0, decision: "APPROVED", reason: "" })).toMatchObject({ ok: true });
      const matches = await connection.database.collection("Notification").find({ kind: "search" }).toArray();
      expect(matches).toEqual([expect.objectContaining({ emailStatus: null })]);
      expect(matches[0].userId.toHexString()).toBe(buyer.id);
    });

    it("reminds watchers once in the final hour before opening and suppresses stale and unwanted emails", async () => {
      const listing = await seed({ status: "UPCOMING", reviewStatus: "APPROVED", watchersIds: [buyer.id, other.id, seller.id] });
      const email = installFakeEmail();
      vi.stubEnv("NEXTAUTH_URL", "https://bidlane.example");
      try {
        await repositories.users.updatePreferences(buyer.id, { auctionStartEmailsEnabled: true });
        const now = new Date();
        const schedule = (startsAt: Date, scheduleId?: string) => startAuction({
          sellerId: seller.id, listingId: listing.id, startingBid: 0, bidIncrement: 1, startsAt,
          endsAt: new Date(now.getTime() + 7200000), scheduleId,
        }, now);
        const first = await schedule(new Date(now.getTime() + 3600001));
        if (!first.ok) throw new Error(first.reason);
        await openScheduledAuctions(now);
        expect(await repositories.notifications.count(buyer.id)).toBe(0);
        await openScheduledAuctions(new Date(now.getTime() + 1));
        await openScheduledAuctions(new Date(now.getTime() + 2));
        expect(await repositories.notifications.count(buyer.id)).toBe(1);
        const startsAt = new Date(now.getTime() + 1800000);
        expect(await schedule(startsAt, first.scheduleId)).toMatchObject({ ok: true });
        expect(await sendNotificationEmails()).toMatchObject({ sent: 0 });
        await openScheduledAuctions(now);
        expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
        expect(email.sent[0].message).toMatchObject({ to: [buyer.email], subject: "Bidding opens soon — 2020 Porsche 911" });
        await openScheduledAuction(listing.id, startsAt);
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(startsAt);
        expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
        expect(email.sent[1].message).toMatchObject({ to: [buyer.email], subject: "Bidding is open — 2020 Porsche 911" });
        expect(await repositories.notifications.count(other.id)).toBe(3);
      } finally {
        vi.useRealTimers();
        email.uninstall();
      }
    });

    it("accepts the first eligible bid at the promised time even before the opening job runs", async () => {
      const listing = await seed({ status: "UPCOMING", reviewStatus: "APPROVED", watchersIds: [other.id] });
      const now = new Date(), startsAt = new Date(now.getTime() + 60000), endsAt = new Date(now.getTime() + 7200000);
      const terms = { sellerId: seller.id, listingId: listing.id, startingBid: 700, bidIncrement: 20, startsAt, endsAt };
      const scheduled = await startAuction(terms, now);
      if (!scheduled.ok) throw new Error(scheduled.reason);
      expect(await startAuction({ ...terms, scheduleId: scheduled.scheduleId, startsAt: new Date(now.getTime() + 90000) }, startsAt))
        .toMatchObject({ ok: false, reason: "not-upcoming" });
      const firstBid = { bidder: buyer, listingId: listing.id, amount: 700, key: "scheduled-first-bid-001" };
      expect(await placeBid(firstBid, () => new Date(startsAt.getTime() - 1))).toMatchObject({ ok: false, reason: "not-open" });
      expect(await placeBid(firstBid, () => startsAt)).toMatchObject({ ok: true, replayed: false });
      expect(await placeBid(firstBid, () => startsAt)).toMatchObject({ ok: true, replayed: true });
      expect(await repositories.auctions.find(listing.id)).toMatchObject({ status: "LIVE", currentBid: 700, scheduleId: null });
      expect(await repositories.notifications.count(other.id)).toBe(1);
      expect(state.trigger.mock.calls.filter(([, event]) => event === "auction-started")).toHaveLength(1);
    });

    it("keeps legacy dates inert and returns a missed window to the seller without telling watchers it opened", async () => {
      const listing = await seed({ status: "UPCOMING", reviewStatus: "APPROVED", watchersIds: [buyer.id] });
      const now = new Date(), startsAt = new Date(now.getTime() + 60000), endsAt = new Date(now.getTime() + 120000);
      expect(await openScheduledAuctions(now)).toMatchObject({ checked: 0 });
      await startAuction({ sellerId: seller.id, listingId: listing.id, startingBid: 1000, bidIncrement: 100, startsAt, endsAt }, now);
      await rejectWrites("Notification", async () => {
        expect(await openScheduledAuctions(startsAt)).toMatchObject({ failed: 1 });
        expect(await repositories.auctions.find(listing.id)).toMatchObject({ status: "UPCOMING", auctionStartsAt: startsAt });
      });
      expect(await openScheduledAuctions(endsAt)).toMatchObject({ opened: 0, missed: 1 });
      expect(await repositories.auctions.find(listing.id)).toMatchObject({
        status: "UPCOMING", scheduleId: null, auctionStartsAt: null, reviewStatus: "APPROVED",
      });
      expect(await repositories.notifications.count(buyer.id)).toBe(0);
      expect(await repositories.notifications.list(seller.id, true, null)).toContainEqual(
        expect.objectContaining({ title: "Your auction could not open" }),
      );
    });

    it("opens once at the scheduled time even when the job and a viewer race", async () => {
      const listing = await seed({ status: "UPCOMING", reviewStatus: "APPROVED", watchersIds: [buyer.id, buyer.id] });
      const now = new Date(), startsAt = new Date(now.getTime() + 60000);
      const endsAt = new Date(now.getTime() + 7200000);
      const scheduled = await startAuction({
        sellerId: seller.id, listingId: listing.id, startingBid: 600, bidIncrement: 20, startsAt, endsAt,
      }, now);
      expect(scheduled.ok).toBe(true);
      expect(await bid(buyer, listing.id)).toMatchObject({ ok: false, reason: "not-open" });
      expect(await openScheduledAuction(listing.id, now)).toMatchObject({ ok: false, reason: "not-due" });
      expect(await repositories.notifications.count(buyer.id)).toBe(0);
      await Promise.all([openScheduledAuction(listing.id, startsAt), openScheduledAuctions(startsAt)]);
      expect(await repositories.auctions.find(listing.id)).toMatchObject({
        status: "LIVE", auctionStartsAt: startsAt, auctionEndsAt: endsAt, scheduleId: null,
      });
      expect(await repositories.notifications.count(buyer.id)).toBe(1);
      expect(await repositories.notifications.count(seller.id)).toBe(2);
      expect(state.trigger.mock.calls.filter(([, event]) => event === "auction-started")).toHaveLength(1);
      expect(await openScheduledAuctions(startsAt)).toMatchObject({ checked: 0 });
    });

    it.each(["missing", "null", "zero"])(
      "starts an approved legacy revision with a %s revision field",
      async (kind) => {
        const listing = await seed({
          status: "UPCOMING",
          reviewStatus: "APPROVED",
          reviewRevision: kind === "null" ? null : 0,
          watchersIds: [buyer.id, buyer.id, seller.id],
        });
        if (kind === "missing")
          await connection.database
            .collection("Listing")
            .updateOne(
              { _id: new ObjectId(listing.id) },
              { $unset: { reviewRevision: "" } },
            );
        expect((await start(listing.id)).ok).toBe(true);
        const raw = await connection.database
          .collection("Listing")
          .findOne({ _id: new ObjectId(listing.id) }, { promoteLongs: false });
        expect(raw?.status).toBe("LIVE");
        expect(Long.isLong(raw?.startingBid)).toBe(true);
        expect(Long.isLong(raw?.bidIncrement)).toBe(true);
        expect(
          await connection.database
            .collection("Notification")
            .countDocuments({}),
        ).toBe(1);
        expect(
          (
            await connection.database
              .collection("Notification")
              .findOne({}, { promoteLongs: false })
          )?.userId,
        ).toEqual(new ObjectId(buyer.id));
      },
    );

    it("allows one concurrent start and rolls back a start whose notification fails", async () => {
      const listing = await seed({
        status: "UPCOMING",
        reviewStatus: "APPROVED",
        watchersIds: [buyer.id],
      });
      await rejectWrites("Notification", async () => {
        await expect(start(listing.id)).rejects.toMatchObject({ code: 121 });
        expect((await repositories.auctions.find(listing.id))?.status).toBe(
          "UPCOMING",
        );
        expect(state.trigger).not.toHaveBeenCalled();
      });
      const responses = await Promise.all([
        start(listing.id),
        start(listing.id),
      ]);
      // The loser is refused at the claim, or on reread if the driver retried
      // its transaction after the winner committed. Both map to 409.
      const [loser, winner] = responses
        .map((item) => (item.ok ? "started" : item.reason))
        .sort();
      expect(winner).toBe("started");
      expect(["already-started", "not-upcoming"]).toContain(loser);
      expect(
        await connection.database.collection("Notification").countDocuments({}),
      ).toBe(1);
      expect(
        state.trigger.mock.calls.filter(
          ([, event]) => event === "auction-started",
        ),
      ).toHaveLength(1);
    });

    it("lets only the seller start an auction, and only with a future deadline", async () => {
      const listing = await seed({ status: "UPCOMING", reviewStatus: "APPROVED" });
      const request = {
        listingId: listing.id,
        startingBid: 1000,
        bidIncrement: 100,
        endsAt: new Date(Date.now() + 3600000),
      };
      expect(await startAuction({ ...request, sellerId: buyer.id })).toEqual({
        ok: false,
        reason: "not-seller",
      });
      expect(
        await startAuction({ ...request, sellerId: seller.id, endsAt: new Date(Date.now() - 1) }),
      ).toEqual({ ok: false, reason: "ends-in-past" });
      expect((await repositories.auctions.find(listing.id))?.status).toBe("UPCOMING");
      expect(state.trigger).not.toHaveBeenCalled();
    });

    it.each(["missing", "null"] as const)(
      "requires Approval to start a legacy Listing with a %s status",
      async (kind) => {
        const approved = await seed({ status: "UPCOMING", reviewStatus: "APPROVED" });
        const pending = await seed({ status: "UPCOMING", reviewStatus: "PENDING" });
        await connection.database
          .collection("Listing")
          .updateMany(
            { _id: { $in: [new ObjectId(approved.id), new ObjectId(pending.id)] } },
            kind === "missing" ? { $unset: { status: "" } } : { $set: { status: null } },
          );
        expect((await repositories.auctions.find(approved.id))?.status).toBe("UPCOMING");
        expect(await start(pending.id)).toEqual({ ok: false, reason: "not-approved" });
        expect(await start(approved.id)).toMatchObject({ ok: true });
        expect((await repositories.auctions.find(approved.id))?.status).toBe("LIVE");
      },
    );

    it("rejects an unapproved listing and a stale approval revision at the native claim", async () => {
      const listing = await seed({
        status: "UPCOMING",
        reviewStatus: "PENDING",
      });
      expect(await start(listing.id)).toEqual({
        ok: false,
        reason: "not-approved",
      });
      await connection.database
        .collection("Listing")
        .updateOne(
          { _id: new ObjectId(listing.id) },
          { $set: { reviewStatus: "APPROVED", reviewRevision: Long.ONE } },
        );
      const stale = (await repositories.auctions.find(listing.id))!;
      await connection.database
        .collection("Listing")
        .updateOne(
          { _id: new ObjectId(listing.id) },
          { $set: { reviewRevision: Long.fromNumber(2) } },
        );
      expect(
        await withNativeTransaction(
          (tx) =>
            tx.auctions.start(stale, {
              auctionStartsAt: new Date(),
              auctionEndsAt: listing.auctionEndsAt!,
              startingBid: 1000,
              bidIncrement: 100,
            }),
          commandTransactionLimits,
        ),
      ).toEqual({ count: 0 });
      expect(state.trigger).not.toHaveBeenCalled();
    });

    it("finalizes once under concurrent callers and saves seller/winner notifications together", async () => {
      const listing = await seed({
        auctionEndsAt: new Date(Date.now() - 1000),
        currentBid: 1200,
        highestBidderId: buyer.id,
        biddersIds: [buyer.id, buyer.id],
      });
      const now = new Date();
      const results = await Promise.all([
        finalizeAuction(listing.id, now),
        finalizeAuction(listing.id, now),
      ]);
      expect(results.map((item) => item.ok && item.endedNow).sort()).toEqual([
        false,
        true,
      ]);
      expect(
        await connection.database
          .collection("Listing")
          .findOne({ _id: new ObjectId(listing.id) }, { promoteLongs: false }),
      ).toMatchObject({
        status: "ENDED",
        result: "SOLD",
        auctionEndsAt: listing.auctionEndsAt,
        finalizedAt: now,
      });
      expect(
        await connection.database.collection("Notification").countDocuments({}),
      ).toBe(2);
      expect(
        state.trigger.mock.calls.filter(
          ([, event]) => event === "auction-ended",
        ),
      ).toHaveLength(1);
      expect(
        (await retryFinalization(request({ listingId: listing.id }))).status,
      ).toBe(200);
      expect(
        await connection.database.collection("Notification").countDocuments({}),
      ).toBe(2);
    });

    it("emails the seller and winner once and leaves other bidders' Results in-app", async () => {
      const listing = await seed({
        auctionEndsAt: new Date(Date.now() - 1000),
        currentBid: 1200,
        highestBidderId: buyer.id,
        biddersIds: [other.id, buyer.id, buyer.id],
      });
      const email = installFakeEmail();
      vi.stubEnv("NEXTAUTH_URL", "https://bidlane.example");
      try {
        await finalizeAuction(listing.id);
        const [sale] = await repositories.notifications.list(seller.id, true, null);
        const [win] = await repositories.notifications.list(buyer.id, true, null);
        expect(await repositories.notifications.unreadCount(other.id)).toBe(1);
        email.failNext(new EmailProviderError("network_error", true));
        expect(await sendNotificationEmails()).toMatchObject({ checked: 2, sent: 1, retried: 1 });
        await connection.database.collection("Notification").updateOne(
          { emailStatus: "PENDING" }, { $set: { emailNextAttemptAt: new Date(0) } },
        );
        expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
        expect(email.attempted[2]).toEqual(email.attempted[0]);
        expect(email.sent).toEqual(expect.arrayContaining([
          expect.objectContaining({
            idempotencyKey: `auction-result/${sale.id}`,
            message: expect.objectContaining({ to: [seller.email], subject: "Your vehicle sold — 2020 Porsche 911" }),
          }),
          expect.objectContaining({
            idempotencyKey: `auction-result/${win.id}`,
            message: expect.objectContaining({ to: [buyer.email], subject: "You won the auction — 2020 Porsche 911" }),
          }),
        ]));
        await finalizeAuction(listing.id);
        expect(await sendNotificationEmails()).toMatchObject({ checked: 0 });
      } finally {
        email.uninstall();
      }
    });

    it("queues an Unsold Result only for the seller and respects an opt-out after Finalization", async () => {
      const listing = await seed({
        auctionEndsAt: new Date(Date.now() - 1000),
        currentBid: 1200,
        reservePrice: 1500,
        highestBidderId: buyer.id,
        biddersIds: [buyer.id],
      });
      const email = installFakeEmail();
      vi.stubEnv("NEXTAUTH_URL", "https://bidlane.example");
      try {
        await finalizeAuction(listing.id);
        await repositories.users.updatePreferences(seller.id, { auctionResultEmailsEnabled: false });
        expect(await repositories.users.preferences(seller.id)).toMatchObject({ auctionResultEmailsEnabled: false });
        expect(await sendNotificationEmails()).toMatchObject({ checked: 1, skipped: 1 });
        expect(email.attempted).toHaveLength(0);
        expect(await repositories.notifications.unreadCount(seller.id)).toBe(1);
        expect(await repositories.notifications.unreadCount(buyer.id)).toBe(1);
      } finally {
        email.uninstall();
      }
    });

    it("rolls back finalization on a notification failure and retries on the next run", async () => {
      const listing = await seed({
        auctionEndsAt: new Date(Date.now() - 1000),
      });
      await rejectWrites("Notification", async () => {
        await expect(finalizeAuction(listing.id)).rejects.toMatchObject({
          code: 121,
        });
        expect(
          await connection.database
            .collection("Listing")
            .findOne(
              { _id: new ObjectId(listing.id) },
              { promoteLongs: false },
            ),
        ).toMatchObject({
          status: "LIVE",
          result: null,
          updatedAt: listing.updatedAt,
        });
        expect(state.trigger).not.toHaveBeenCalled();
      });
      expect(await finalizeAuction(listing.id)).toMatchObject({
        ok: true,
        endedNow: true,
        result: "RESERVE_NOT_MET",
      });
    });

    it("rejects malformed legacy dates before changing auction state", async () => {
      const listing = await seed();
      await connection.database
        .collection("Listing")
        .updateOne(
          { _id: new ObjectId(listing.id) },
          { $set: { auctionEndsAt: "2020-01-01" } },
        );
      await expect(finalizeAuction(listing.id)).rejects.toThrow(
        "Stored Listing has an invalid auctionEndsAt",
      );
      const raw = await connection.database
        .collection("Listing")
        .findOne({ _id: new ObjectId(listing.id) });
      expect(raw?.status).toBe("LIVE");
      expect(
        await connection.database.collection("Notification").countDocuments({}),
      ).toBe(0);
      expect(state.trigger).not.toHaveBeenCalled();
    });

    it("rejects stale finalization after a last-minute extension or price change", async () => {
      const listing = await seed({
        auctionEndsAt: new Date(Date.now() + 30000),
      });
      const stale = (await repositories.auctions.find(listing.id))!;
      expect((await bid(buyer, listing.id)).ok).toBe(true);
      expect(
        await withNativeTransaction(
          (tx) => tx.auctions.finish(stale, "RESERVE_NOT_MET", new Date()),
          commandTransactionLimits,
        ),
      ).toEqual({ count: 0 });
      expect(
        await finalizeAuction(
          listing.id,
          new Date(listing.auctionEndsAt!.getTime() + 1),
        ),
      ).toMatchObject({ ok: false, reason: "not-due" });
      const current = (await repositories.auctions.find(listing.id))!;
      await connection.database
        .collection("Listing")
        .updateOne(
          { _id: new ObjectId(listing.id) },
          { $set: { currentBid: Long.fromNumber(1100) } },
        );
      expect(
        await withNativeTransaction(
          (tx) => tx.auctions.finish(current, "SOLD", new Date()),
          commandTransactionLimits,
        ),
      ).toEqual({ count: 0 });
    });

    it("bounds scheduled finalization batches and excludes future and upcoming auctions", async () => {
      await seed({ auctionEndsAt: new Date(Date.now() - 2000) });
      await seed({ auctionEndsAt: new Date(Date.now() - 1000) });
      await seed();
      await seed({
        status: "UPCOMING",
        auctionEndsAt: new Date(Date.now() - 1000),
      });
      expect(await finalizeExpiredAuctions(new Date(), 1)).toEqual({
        checked: 1,
        finalized: 1,
        skipped: 0,
        failed: 0,
        hasMore: true,
      });
      expect(await finalizeExpiredAuctions(new Date(), 100)).toEqual({
        checked: 1,
        finalized: 1,
        skipped: 0,
        failed: 0,
        hasMore: false,
      });
      expect(
        await connection.database
          .collection("Listing")
          .countDocuments({ status: "LIVE" }),
      ).toBe(1);
    });

    async function restrictionCase(scope: "bidding" | "selling") {
      const { admin, decision } = await declarationCase();
      await updateProblemReport(admin, {
        action: "resolve",
        id: decision.id,
        revision: 0,
        resolution: "Reviewed",
      });
      const target = scope === "bidding" ? buyer : seller;
      const preview = await repositories.sanctions.preview(admin.id, decision.id);
      const account = preview!.find((row) => row.id === target.id)!;
      const input = {
        action: "restrict",
        scope,
        target: target.id,
        report: decision.id,
        confirmed: true,
        grounds: "Private evidence",
        message: "Please contact support",
        end: null,
        revision: account.revisions[scope],
        schedules: scope === "selling" ? account.schedules.map((s) => s.key) : [],
      } as const;
      return { admin, input, impose: () => decideSanction(admin.id, input) };
    }

    it("restricts new bidding without undoing accepted bids or revealing evidence", async () => {
      const live = await seed();
      const acceptedBid = await bid(buyer, live.id);
      expect(acceptedBid.ok).toBe(true);
      const { impose } = await restrictionCase("bidding");
      expect(await impose()).toEqual({ ok: true });
      expect(await impose()).toMatchObject({ reason: "stale" });
      expect(await bid(buyer, live.id)).toMatchObject({ ok: true, replayed: true });
      expect(await bid(buyer, (await seed()).id, 1000, "another-request-001")).toMatchObject({
        reason: "restricted",
      });
      const visible = await repositories.sanctions.current(buyer.id);
      expect(visible).toMatchObject([{ scope: "bidding", message: "Please contact support" }]);
      expect(JSON.stringify(visible)).not.toContain("Private evidence");
      await finalizeAuction(live.id, new Date(Date.now() + 7200000));
      for (const step of ["payment", "paperwork", "pickup"] as const) {
        for (const participant of [seller, buyer])
          expect((await confirmCompletion(live.id, participant.id, { step, completed: true })).ok).toBe(true);
      }
    });
    it("requires fresh schedule confirmation and never reopens a cancelled start after lift", async () => {
      const listing = await seed({ status: "UPCOMING", reviewStatus: "APPROVED" });
      const { admin, input, impose } = await restrictionCase("selling");
      const startsAt = new Date(Date.now() + 60000);
      const terms = {
        sellerId: seller.id,
        listingId: listing.id,
        startingBid: 700,
        bidIncrement: 20,
        startsAt,
        endsAt: new Date(Date.now() + 7200000),
      };
      const scheduled = await startAuction(terms);
      if (!scheduled.ok) throw new Error(scheduled.reason);
      expect(await impose()).toMatchObject({ reason: "stale" });
      const fresh = { ...input, schedules: [scheduled.scheduleId!] };
      expect(await decideSanction(admin.id, fresh)).toEqual({ ok: true });
      expect(await startAuction(terms)).toMatchObject({ reason: "restricted" });
      expect(await repositories.auctions.find(listing.id)).toMatchObject({
        scheduleId: null,
        reviewStatus: "APPROVED",
      });
      const [restriction] = await repositories.sanctions.current(seller.id);
      const lift = { action: "lift", decision: restriction.id, grounds: "Reviewed", confirmed: true } as const;
      expect(await decideSanction(admin.id, lift)).toEqual({ ok: true });
      expect(await decideSanction(admin.id, lift)).toMatchObject({ reason: "stale" });
      expect(await openScheduledAuction(listing.id, startsAt)).toMatchObject({ reason: "not-due" });
      expect((await startAuction(terms)).ok).toBe(true);
    });
    it("rolls back cancelled schedules and standing when saving the Notification fails", async () => {
      const listing = await seed({ status: "UPCOMING", reviewStatus: "APPROVED" });
      const schedule = await startAuction({
        sellerId: seller.id,
        listingId: listing.id,
        startingBid: 700,
        bidIncrement: 20,
        startsAt: new Date(Date.now() + 60000),
        endsAt: new Date(Date.now() + 7200000),
      });
      if (!schedule.ok) throw new Error(schedule.reason);
      const { impose, admin } = await restrictionCase("selling");
      await rejectWrites("Notification", async () => {
        await expect(impose()).rejects.toMatchObject({ code: 121 });
      });
      expect(await repositories.sanctions.history(admin.id, 0, 10)).toEqual([]);
      expect(await repositories.auctions.find(listing.id)).toMatchObject({ scheduleId: schedule.scheduleId });
      expect(await impose()).toEqual({ ok: true });
    });

    it("excludes conflicted administrators, unrelated targets and duplicate decisions", async () => {
      const { admin, input, impose } = await restrictionCase("bidding");
      await connection.database
        .collection("User")
        .updateOne({ _id: new ObjectId(seller.id) }, { $set: { role: "ADMIN" } });
      expect(await decideSanction(seller.id, input)).toMatchObject({ reason: "stale" });
      expect(await decideSanction(admin.id, { ...input, target: admin.id })).toMatchObject({ reason: "stale" });
      expect((await Promise.all([impose(), impose()])).filter((result) => result.ok)).toHaveLength(1);
      expect(await repositories.sanctions.history(seller.id, 0, 10)).toHaveLength(0);
      const [decision] = await repositories.sanctions.history(admin.id, 0, 10);
      expect(
        await decideSanction(seller.id, {
          action: "lift",
          decision: decision._id,
          confirmed: true,
          grounds: "No",
        }),
      ).toMatchObject({ reason: "stale" });
      const notices = await connection.database
        .collection("Notification")
        .find({ eventKey: /^sanction:/ })
        .toArray();
      expect(notices).toHaveLength(1);
      expect(notices[0].userId.toHexString()).toBe(buyer.id);
      expect(JSON.stringify(notices)).not.toContain(input.grounds);
    });

    it("restores bidding at the exact expiry instant, preserving the independent selling restriction", async () => {
      const { admin, input } = await restrictionCase("bidding");
      const end = new Date(Date.now() + 60000);
      expect(await decideSanction(admin.id, { ...input, end: end.toISOString() })).toEqual({ ok: true });
      expect(await decideSanction(admin.id, { ...input, scope: "selling" })).toEqual({ ok: true });
      const listing = await seed();
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(end.getTime() - 1);
        expect(await bid(buyer, listing.id)).toMatchObject({ reason: "restricted" });
        vi.setSystemTime(end);
        expect((await bid(buyer, listing.id)).ok).toBe(true);
        expect(await repositories.sanctions.current(buyer.id)).toMatchObject([{ scope: "selling" }]);
        expect(await decideSanction(admin.id, input)).toMatchObject({ reason: "stale" });
        const [account] = (await repositories.sanctions.preview(admin.id, input.report))!;
        expect(await decideSanction(admin.id, { ...input, revision: account.revisions.bidding })).toEqual({
          ok: true,
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("serializes a new Scheduled start against a selling restriction", async () => {
      const listing = await seed({ status: "UPCOMING", reviewStatus: "APPROVED" });
      const { impose } = await restrictionCase("selling");
      const [decision, scheduled] = await Promise.all([
        impose(),
        startAuction({ listingId: listing.id, sellerId: seller.id, startingBid: 700, bidIncrement: 20,
          startsAt: new Date(Date.now()+60000), endsAt: new Date(Date.now()+7200000) }),
      ]);
      expect(Number(decision.ok) + Number(scheduled.ok)).toBe(1);
      const current = await repositories.auctions.find(listing.id);
      expect(current?.scheduleId).toBe(scheduled.ok ? scheduled.scheduleId : null);
    });

    it.each(["worker", "first bid", "manual", "countdown"] as const)(
      "serializes a selling restriction against the %s opening",
      async (path) => {
        const listing = await seed({ status: "UPCOMING", reviewStatus: "APPROVED" });
        const startsAt = new Date(Date.now() + 60000);
        const terms = {
          sellerId: seller.id,
          listingId: listing.id,
          startingBid: 700,
          bidIncrement: 20,
          endsAt: new Date(Date.now() + 7200000),
        };
        const scheduled = await startAuction({ ...terms, startsAt });
        if (!scheduled.ok) throw new Error(scheduled.reason);
        const { impose } = await restrictionCase("selling");
        const open = async () => {
          if (path === "worker") return openScheduledAuction(listing.id, startsAt);
          if (path === "manual") return startAuction({ ...terms, scheduleId: scheduled.scheduleId });
          if (path === "countdown") {
            vi.useFakeTimers({ toFake: ["Date"] });
            try {
              vi.setSystemTime(startsAt);
              return await countdown(request({ listingId: listing.id }));
            } finally {
              vi.useRealTimers();
            }
          }
          return placeBid({ bidder: buyer, listingId: listing.id, amount: 700, key: "race-opening-000001" }, () => startsAt);
        };
        const [restriction, opening] = await Promise.all([impose(), open()]);
        expect(Number(restriction.ok) + Number(opening.ok)).toBe(1);
        expect(await repositories.auctions.find(listing.id)).toMatchObject({
          status: opening.ok ? "LIVE" : "UPCOMING",
          scheduleId: null,
        });
      },
    );
    it("serializes new bids against sanctions without disqualifying the winner", async () => {
      const listing = await seed();
      const { impose } = await restrictionCase("bidding");
      const [decision, attempt] = await Promise.all([impose(), bid(buyer, listing.id)]);
      expect(decision.ok).toBe(true);
      if (attempt.ok) {
        expect(await bid(buyer, listing.id)).toMatchObject({ ok: true, replayed: true });
      } else expect(attempt.reason).toBe("restricted");
      expect(await bid(buyer, listing.id, 1200, "bid-after-restriction")).toMatchObject({ reason: "restricted" });
    });

    it("refuses a decision when the administrator was demoted after the transaction snapshot", async () => {
      const { admin, impose } = await restrictionCase("bidding");
      const original = provider.withNativeTransaction;
      let demote = true;
      const spy = vi.spyOn(provider, "withNativeTransaction").mockImplementation((operation, options) =>
        original(async tx => {
          if (demote) {
            demote = false;
            await tx.users.byId(admin.id);
            await connection.database.collection("User").updateOne(
              { _id: new ObjectId(admin.id) }, { $set: { role: "USER" } },
            );
          }
          return operation(tx);
        }, options));
      try {
        expect(await impose()).toMatchObject({ reason: "not-admin" });
        expect(await repositories.sanctions.current(buyer.id)).toEqual([]);
      } finally {
        spy.mockRestore();
      }
    });

    it("suppresses queued Watcher emails and preserves cancelled starts in the seller’s Notification after lift", async () => {
      const listing = await seed({ status: "UPCOMING", reviewStatus: "APPROVED", watchersIds: [buyer.id] });
      const email = installFakeEmail();
      vi.stubEnv("NEXTAUTH_URL", "https://bidlane.example");
      try {
        await repositories.users.updatePreferences(buyer.id, { auctionStartEmailsEnabled: true });
        const now = new Date();
        await startAuction({ sellerId: seller.id, listingId: listing.id, startingBid: 700, bidIncrement: 20,
          startsAt: new Date(now.getTime() + 60000), endsAt: new Date(now.getTime() + 7200000) });
        expect(await openScheduledAuctions(now)).toMatchObject({ reminded: 1 });
        const { admin, impose } = await restrictionCase("selling");
        expect(await impose()).toEqual({ ok: true });
        const [restriction] = await repositories.sanctions.current(seller.id);
        await decideSanction(admin.id, { action: "lift", decision: restriction.id, grounds: "Reviewed", confirmed: true });
        expect(await sendNotificationEmails()).toMatchObject({ sent: 0 });
        const notices = await repositories.notifications.list(seller.id, false, null);
        expect(notices.some(n => n.message.includes(listing.id) && n.message.includes("new times"))).toBe(true);
      } finally {
        email.uninstall();
      }
    });
    async function declarationCase(fields: Parameters<typeof seed>[0] = {}) {
      const { id } = await seed({ status: "ENDED", result: "SOLD", highestBidderId: buyer.id, ...fields });
      const admin = { id: other.id, role: "ADMIN" };
      await connection.database.collection("User").updateOne({ _id: new ObjectId(admin.id) }, { $set: { role: "ADMIN" } });
      const input = { number: 1, category: "pickup", description: "Missed pickup" } as const;
      await repositories.problemReports.submit(id, buyer.id, input, new Date());
      const decision = {
        id: `${id}:${buyer.id}:1`, revision: 0, action: "resolve-and-declare-failure",
        confirmed: true, category: "paymentReversal", explanation: "Private evidence", resolution: "Case closed",
      } as const;
      return { id, admin, decision, input, declare: () => updateProblemReport(admin, decision) };
    }

    it("commits one Failure declaration after Transaction complete and refuses a repeated submission", async () => {
      const at = new Date();
      const confirmations = {
        paymentBuyerConfirmedAt: at, paymentSellerConfirmedAt: at, paperworkBuyerConfirmedAt: at,
        paperworkSellerConfirmedAt: at, pickupBuyerConfirmedAt: at, pickupSellerConfirmedAt: at,
      };
      const { id, admin, declare, decision } = await declarationCase(confirmations);
      const users = connection.database.collection("User");
      const before = await users.find().toArray();
      await declare();
      expect(await declare()).toEqual({ ok: false, reason: "stale" });
      const listing = await connection.database.collection("Listing").findOne({ _id: new ObjectId(id) });
      expect(listing).toMatchObject({
        ...confirmations, result: "SOLD", handoffFailedAt: expect.any(Date), handoffFailureCategory: "paymentReversal",
        completionReminderDueAt: null, completionReminderClaimedFor: null,
      });
      expect(await users.find().toArray()).toEqual(before);
      expect(await connection.database.collection("ProblemReport").findOne()).toMatchObject({
        status: "resolved", resolvedAt: listing!.handoffFailedAt, resolution: "Case closed",
        history: [{ action: "resolve", at: listing!.handoffFailedAt, adminId: new ObjectId(admin.id),
          failure: { reportId: decision.id, category: "paymentReversal", explanation: "Private evidence" } }],
      });
      const [visible] = await repositories.problemReports.forReporter(buyer.id, [id]);
      expect(visible.resolution).toBe("Case closed");
      expect(visible).not.toHaveProperty("history");
    });

    it("keeps a committed Failure declaration whose response is lost and refuses the retry", async () => {
      const { id, declare } = await declarationCase();
      const original = provider.withNativeTransaction;
      const spy = vi.spyOn(provider, "withNativeTransaction").mockImplementation(async (operation, options) => {
        await original(operation, options);
        throw new Error("Connection lost after commit");
      });
      try {
        await expect(declare()).rejects.toThrow("Connection lost after commit");
      } finally {
        spy.mockRestore();
      }
      const listing = await connection.database.collection("Listing").findOne({ _id: new ObjectId(id) });
      expect(listing).toMatchObject({ handoffFailedAt: expect.any(Date), handoffFailureCategory: "paymentReversal" });
      expect(await declare()).toEqual({ ok: false, reason: "stale" });
      expect(await connection.database.collection("Listing").findOne({ _id: new ObjectId(id) })).toEqual(listing);
      expect(await connection.database.collection("ProblemReport").findOne()).toMatchObject({
        status: "resolved", history: [{ action: "resolve", failure: { category: "paymentReversal" } }],
      });
      expect(await connection.database.collection("Notification").countDocuments()).toBe(3);
      expect(state.trigger).not.toHaveBeenCalled();
    });

    it("rechecks administrator status inside the Failure declaration transaction", async () => {
      const { admin, declare, decision } = await declarationCase();
      const users = connection.database.collection("User");
      await users.updateOne({ _id: new ObjectId(admin.id) }, { $set: { role: "USER" } });
      expect(await declare()).toEqual({ ok: false, reason: "not-admin" });
      for (const participant of [buyer, seller]) {
        await users.updateOne({ _id: new ObjectId(participant.id) }, { $set: { role: "ADMIN" } });
        expect(await updateProblemReport({ id: participant.id, role: "ADMIN" }, decision)).toEqual({ ok: false, reason: "stale" });
      }
      expect(await repositories.problemReports.queue(admin.id, false, 0, 1)).toMatchObject([{ history: [] }]);
      expect(state.trigger).not.toHaveBeenCalled();
    });

    it("sends neutral Failure declaration notices and a reporter-only Resolution once", async () => {
      const { id, declare } = await declarationCase();
      expect(await declare()).toEqual({ ok: true });
      expect(await declare()).toEqual({ ok: false, reason: "stale" });
      const rows = await connection.database.collection("Notification").find().toArray();
      expect(rows).toHaveLength(3);
      for (const user of [buyer, seller]) {
        expect(rows).toContainEqual(expect.objectContaining({
          userId: new ObjectId(user.id), eventKey: `handoff-failed:${id}`, tone: "neutral",
          href: `/account/shipments#transaction-${id}`, title: "Failed handoff",
          emailStatus: null, emailListingId: null,
        }));
      }
      expect(rows).toContainEqual(expect.objectContaining({
        userId: new ObjectId(buyer.id), href: `/account/shipments#report-${id}-1`,
      }));
      expect(JSON.stringify(rows)).not.toMatch(/Private evidence|paymentReversal|Case closed|Missed pickup/);
      expect(JSON.stringify(rows.filter(row => row.title === "Failed handoff"))).not.toMatch(/report|resolution/i);
      expect(state.trigger.mock.calls).toEqual([
        [`private-user-${buyer.id}`, "notifications-changed", {}],
        [`private-user-${seller.id}`, "notifications-changed", {}],
      ]);
    });

    it.each(["report", "listing", "resolution", "first notice", "second notice"])(
      "rolls back a Failure declaration interrupted after the %s write", async stage => {
        const { id, declare } = await declarationCase({ completionReminderDueAt: new Date() });
        const db = connection.database;
        const before = await db.collection("Listing").findOne({ _id: new ObjectId(id) });
        if (stage === "report") {
          await rejectWrites("Listing", async () => {
            await expect(declare()).rejects.toMatchObject({ code: 121 });
          });
        } else if (stage === "second notice") {
          const original = provider.withNativeTransaction;
          const spy = vi.spyOn(provider, "withNativeTransaction").mockImplementation((operation, options) =>
            original(async tx => {
              await operation(tx);
              throw new Error("Interrupted before commit");
            }, options));
          try {
            await expect(declare()).rejects.toThrow("Interrupted before commit");
          } finally {
            spy.mockRestore();
          }
        } else {
          const validator = stage === "listing" ? { kind: { $ne: "report" } } : {
            $nor: [{ eventKey: `handoff-failed:${id}`, userId: new ObjectId(stage === "resolution" ? buyer.id : seller.id) }],
          };
          await db.command({ collMod: "Notification", validator });
          try {
            await expect(declare()).rejects.toMatchObject({ code: 121 });
          } finally {
            await db.command({ collMod: "Notification", validator: {} });
          }
        }
        expect(await db.collection("Listing").findOne({ _id: new ObjectId(id) })).toEqual(before);
        expect(await db.collection("ProblemReport").findOne()).toMatchObject({ status: "open", history: [] });
        expect(await db.collection("Notification").countDocuments()).toBe(0);
        expect(state.trigger).not.toHaveBeenCalled();
        expect(await declare()).toEqual({ ok: true });
      },
    );

    it("allows only one Failure declaration across competing reports and later reports", async () => {
      const { id, admin, input, declare, decision } = await declarationCase();
      const second = await repositories.users.create({ name: "Staff", email: "staff@example.com", emailVerified: new Date() });
      await connection.database.collection("User").updateOne({ _id: new ObjectId(second.id) }, { $set: { role: "ADMIN" } });
      const reports = repositories.problemReports;
      await reports.submit(id, seller.id, input, new Date());
      const outcomes = await Promise.all([
        declare(), updateProblemReport({ id: second.id, role: "ADMIN" }, {
          ...decision, id: `${id}:${seller.id}:1`, category: "other",
        }),
      ]);
      expect(outcomes).toContainEqual({ ok: true });
      expect(outcomes).toContainEqual({ ok: false, reason: "stale" });
      const listing = await connection.database.collection("Listing").findOne();
      expect(listing?.handoffFailureCategory).toBe(outcomes[0].ok ? "paymentReversal" : "other");
      const open = await reports.queue(admin.id, false, 0, 10);
      expect(open).toMatchObject([{ status: "open", history: [], role: outcomes[0].ok ? "seller" : "buyer" }]);
      expect(await updateProblemReport(admin, {
        id: open[0].id, action: "resolve", resolution: "Separate response", revision: 0,
      })).toEqual({ ok: true });
      await reports.submit(id, buyer.id, { ...input, number: 2 }, new Date());
      expect(await updateProblemReport(admin, { ...decision, id: `${id}:${buyer.id}:2` })).toEqual({ ok: false, reason: "stale" });
      expect(await reports.queue(admin.id, false, 0, 10)).toMatchObject([{ number: 2, status: "open", history: [] }]);
      expect(await connection.database.collection("Listing").findOne()).toEqual(listing);
      expect(await connection.database.collection("Notification").countDocuments()).toBe(4);
      expect(state.trigger).toHaveBeenCalledTimes(3);
    });

    it("serializes a Failure declaration against a checklist change", async () => {
      const { id, declare } = await declarationCase();
      const [result, change] = await Promise.all([
        declare(), confirmCompletion(id, buyer.id, { step: "payment", completed: true }),
      ]);
      expect(result).toEqual({ ok: true });
      if (!change.ok) expect(change.reason).toBe("failed");
      const final = await repositories.completion.find(id, seller.id);
      expect(final?.failed).toBe(true);
      expect(final?.completion.payment.buyer).toBe(change.ok ? change.checklist.completion.payment.buyer : null);
      expect(await confirmCompletion(id, seller.id, { step: "payment", completed: true })).toEqual({ ok: false, reason: "failed" });
      expect(await connection.database.collection("Listing").findOne()).toMatchObject({
        completionReminderDueAt: null, completionReminderClaimedFor: null,
      });
    });

    it("clears a concurrent reminder claim on Failure declaration and prevents reclaims", async () => {
      const due = new Date();
      const { id, declare } = await declarationCase({ completionReminderDueAt: due });
      await repositories.users.updatePreferences(buyer.id, { completionEmailsEnabled: true });
      await repositories.users.updatePreferences(seller.id, { completionEmailsEnabled: true });
      const [result] = await Promise.all([declare(), queueCompletionReminders(due)]);
      expect(result).toEqual({ ok: true });
      expect(await connection.database.collection("Listing").findOne()).toMatchObject({
        completionReminderDueAt: null, completionReminderClaimedFor: null,
      });
      expect(await repositories.completion.claimReminder(id, due)).toBeNull();
      const email = installFakeEmail();
      vi.stubEnv("NEXTAUTH_URL", "https://bidlane.example");
      try {
        await sendNotificationEmails();
        expect(email.attempted).toHaveLength(0);
      } finally {
        email.uninstall();
      }
    });

    it("refuses a Failure declaration with a stale revision or a changed Handoff", async () => {
      const { id, declare, admin, decision } = await declarationCase();
      expect(await updateProblemReport(admin, { id: decision.id, revision: 0, action: "review" })).toEqual({ ok: true });
      expect(await declare()).toEqual({ ok: false, reason: "stale" });
      const listings = connection.database.collection("Listing");
      for (const fields of [
        { result: "UNSOLD" }, { result: "SOLD", highestBidderId: new ObjectId(admin.id) },
        { highestBidderId: new ObjectId(buyer.id), userId: new ObjectId() },
      ]) {
        await listings.updateOne({ _id: new ObjectId(id) }, { $set: fields });
        expect(await updateProblemReport(admin, { ...decision, revision: 1 })).toEqual({ ok: false, reason: "stale" });
      }
      expect(await repositories.problemReports.queue(admin.id, false, 0, 1)).toMatchObject([
        { status: "reviewing", history: [{ action: "review" }] },
      ]);
      expect(await connection.database.collection("Notification").countDocuments()).toBe(0);
      expect(state.trigger).not.toHaveBeenCalled();
    });

    it("shows independent administrators the Failure declaration and which active reports can still declare one", async () => {
      const { id, admin, input, declare } = await declarationCase();
      const reports = repositories.problemReports;
      await reports.submit(id, seller.id, input, new Date());
      expect(await reports.queue(admin.id, false, 0, 10)).toMatchObject([
        { role: "buyer", handoffFailed: false }, { role: "seller", handoffFailed: false },
      ]);
      expect(await declare()).toEqual({ ok: true });
      expect(await reports.queue(admin.id, false, 0, 10)).toMatchObject([{ role: "seller", handoffFailed: true }]);
      const [resolved] = await reports.queue(admin.id, true, 0, 10);
      expect(resolved).toMatchObject({ role: "buyer", handoffFailed: true, resolution: "Case closed" });
      expect(resolved.history).toEqual([{
        action: "resolve", at: expect.any(String), admin: "Other", note: undefined,
        failure: { category: "paymentReversal", explanation: "Private evidence" },
      }]);
      // Administrators involved in the sale never receive either report or its reason.
      await connection.database.collection("User").updateOne({ _id: new ObjectId(seller.id) }, { $set: { role: "ADMIN" } });
      expect(await reports.queue(seller.id, true, 0, 10)).toEqual([]);
    });

    it("rejects a Failure declaration without explicit confirmation even at the command boundary", async () => {
      const { admin, decision } = await declarationCase();
      const unconfirmed = JSON.parse(JSON.stringify({ ...decision, confirmed: false }));
      expect(await updateProblemReport(admin, unconfirmed)).toMatchObject({ ok: false });
      expect(await repositories.problemReports.queue(admin.id, false, 0, 1)).toMatchObject([{ history: [] }]);
      expect(state.trigger).not.toHaveBeenCalled();
    });

    it("notifies only the reporter once per resolution across retries and subsequent reports", async () => {
      const { id } = await seed({ status: "ENDED", result: "SOLD", highestBidderId: buyer.id });
      const admin = { id: other.id, role: "ADMIN" };
      const reports = repositories.problemReports;
      for (const [reporterId, number] of [[buyer.id, 1], [seller.id, 1], [buyer.id, 2]] as const) {
        await reports.submit(id, reporterId, { number, category: "pickup", description: "Private details" }, new Date());
        const [report] = await reports.queue(admin.id, false, 0, 1);
        const resolve = () => updateProblemReport(admin, {
          action: "resolve", id: report.id, revision: 0, resolution: "Private resolution",
        });
        const outcomes = await Promise.all([resolve(), resolve()]);
        expect(outcomes).toContainEqual({ ok: true });
        expect(outcomes).toContainEqual({ ok: false, reason: "stale" });
        expect(state.trigger.mock.calls).toEqual([[`private-user-${reporterId}`, "notifications-changed", {}]]);
        state.trigger.mockClear();
        const [resolved] = await reports.forReporter(reporterId, [id]);
        const notices = await repositories.notifications.list(reporterId, true, null);
        expect(notices).toHaveLength(number);
        expect(notices[0]).toMatchObject({
          kind: "report", href: `/account/shipments#report-${id}-${number}`,
          createdAt: new Date(resolved.resolvedAt!), readAt: null,
        });
      }
      const rows = await connection.database.collection("Notification").find().toArray();
      expect(rows).toHaveLength(3);
      expect(JSON.stringify(rows)).not.toContain("Private");
      expect(rows.every(row => row.emailStatus === null && row.emailListingId === null)).toBe(true);
    });

    it("leaves a problem report open if its resolution notification cannot be saved", async () => {
      const { id } = await seed({ status: "ENDED", result: "SOLD", highestBidderId: buyer.id });
      const reports = repositories.problemReports;
      await reports.submit(id, seller.id, { number: 1, category: "pickup", description: "Missed pickup" }, new Date());
      const [report] = await reports.queue(other.id, false, 0, 1);
      const resolve = () => updateProblemReport({ id: other.id, role: "ADMIN" }, {
        id: report.id, revision: 0, action: "resolve", resolution: "Pickup rearranged.",
      });
      await rejectWrites("Notification", async () => {
        await expect(resolve()).rejects.toMatchObject({ code: 121 });
      });
      expect(await reports.queue(other.id, false, 0, 1)).toEqual([report]);
      expect(state.trigger).not.toHaveBeenCalled();
      expect(await resolve()).toEqual({ ok: true });
      expect(await repositories.notifications.unreadCount(seller.id)).toBe(1);
    });

    it("notifies only the other participant once per new confirmation, even on concurrent retries", async () => {
      const { id } = await seed({ status: "ENDED", result: "SOLD", highestBidderId: buyer.id });
      const confirm = (completed = true) => confirmCompletion(id, buyer.id, { step: "pickup", completed });
      const notifications = connection.database.collection("Notification");
      const outcomes = await Promise.all([confirm(), confirm()]);
      expect(outcomes.every(result => result.ok)).toBe(true);
      expect(await notifications.countDocuments()).toBe(1);
      expect(await notifications.findOne()).toMatchObject({
        kind: "completion", title: "The buyer confirmed pickup", userId: new ObjectId(seller.id),
        href: `/account/shipments#transaction-${id}`, emailStatus: "PENDING",
      });
      expect(state.trigger.mock.calls).toEqual([[`private-user-${seller.id}`, "notifications-changed", {}]]);
      await confirm(false);
      expect(await notifications.countDocuments()).toBe(1);
      await confirm();
      expect(await notifications.countDocuments()).toBe(2);
    });

    it("starts the stall timer at Finalization and claims one reminder per participant across workers", async () => {
      const now = new Date();
      const { id } = await seed({
        auctionEndsAt: new Date(now.getTime() - 1000), highestBidderId: buyer.id, currentBid: 1000,
        biddersIds: [buyer.id, other.id], watchersIds: [other.id],
      });
      await finalizeAuction(id, now);
      const due = new Date(now.getTime() + 72 * 3600000);
      expect((await queueCompletionReminders(new Date(due.getTime() - 1))).checked).toBe(0);
      state.trigger.mockClear();
      const results = await Promise.all([queueCompletionReminders(due), queueCompletionReminders(due)]);
      expect(results.map(result => result.queued).sort()).toEqual([0, 1]);
      expect((await queueCompletionReminders(due)).checked).toBe(0);
      const notices = await connection.database.collection("Notification").find({ kind: "completion" }).toArray();
      expect(notices.map(row => row.userId.toHexString()).sort()).toEqual([buyer.id, seller.id].sort());
      expect(state.trigger).toHaveBeenCalledTimes(2);
    });

    it("delivers opted-in progress and stall emails through the outbox, preserving the retry payload", async () => {
      const { id } = await seed({ status: "ENDED", result: "SOLD", highestBidderId: buyer.id });
      const email = installFakeEmail();
      vi.stubEnv("NEXTAUTH_URL", "https://bidlane.example");
      try {
        await repositories.users.updatePreferences(seller.id, { completionEmailsEnabled: true });
        expect(await repositories.users.preferences(seller.id)).toMatchObject({ completionEmailsEnabled: true });
        await confirmCompletion(id, buyer.id, { step: "payment", completed: true });
        const [notice] = await repositories.notifications.list(seller.id, true, null);
        email.failNext(new EmailProviderError("network_error", true));
        expect(await sendNotificationEmails()).toMatchObject({ checked: 1, retried: 1 });
        await connection.database.collection("Notification").updateOne(
          { _id: new ObjectId(notice.id) }, { $set: { emailNextAttemptAt: new Date(0) } },
        );
        expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
        expect(email.attempted[1]).toEqual(email.attempted[0]);
        expect(email.sent[0]).toMatchObject({
          idempotencyKey: `completion/${notice.id}`,
          message: { to: [seller.email], subject: "The buyer confirmed payment — 2020 Porsche 911" },
        });

        expect(await queueCompletionReminders(new Date(Date.now() + 72 * 3600000))).toMatchObject({ queued: 1 });
        expect(await sendNotificationEmails()).toMatchObject({ checked: 2, sent: 1, skipped: 1 });
        expect(email.sent[1].message).toMatchObject({
          to: [seller.email], subject: "Your handoff checklist is still open — 2020 Porsche 911",
        });
        expect(await repositories.notifications.unreadCount(buyer.id)).toBe(1);
        expect(await sendNotificationEmails()).toMatchObject({ checked: 0 });
      } finally {
        email.uninstall();
      }
    });

    it("suppresses queued reminders after progress, and suppresses progress emails after opt-out", async () => {
      const now = new Date();
      const { id } = await seed({
        status: "ENDED", result: "SOLD", highestBidderId: buyer.id, completionReminderDueAt: now,
      });
      const email = installFakeEmail();
      vi.stubEnv("NEXTAUTH_URL", "https://bidlane.example");
      try {
        await repositories.users.updatePreferences(buyer.id, { completionEmailsEnabled: true });
        await repositories.users.updatePreferences(seller.id, { completionEmailsEnabled: true });
        await queueCompletionReminders(now);
        await confirmCompletion(id, buyer.id, { step: "pickup", completed: true });
        await repositories.users.updatePreferences(seller.id, { completionEmailsEnabled: false });
        expect(await sendNotificationEmails()).toMatchObject({ checked: 3, skipped: 3 });
        expect(email.attempted).toHaveLength(0);
        expect(await repositories.notifications.unreadCount(seller.id)).toBe(2);
      } finally {
        email.uninstall();
      }
    });

    it("rolls back a confirmation or reminder claim when notification storage fails", async () => {
      const now = new Date();
      const { id } = await seed({
        status: "ENDED", result: "SOLD", highestBidderId: buyer.id, completionReminderDueAt: now,
      });
      await rejectWrites("Notification", async () => {
        await expect(confirmCompletion(id, seller.id, { step: "payment", completed: true })).rejects.toMatchObject({ code: 121 });
        expect((await repositories.completion.find(id, seller.id))?.completion.payment.seller).toBeNull();
        expect(await queueCompletionReminders(now)).toMatchObject({ failed: 1, queued: 0 });
        expect(state.trigger).not.toHaveBeenCalled();
      });
      expect(await queueCompletionReminders(now)).toMatchObject({ failed: 0, queued: 1 });
    });

    it("claims ending-soon reminders once across workers, including a legacy missing marker", async () => {
      const now = new Date();
      const listing = await seed({
        auctionEndsAt: new Date(now.getTime() + 1800000),
        watchersIds: [buyer.id, buyer.id, seller.id],
        biddersIds: [other.id],
        highestBidderId: other.id,
      });
      await connection.database
        .collection("Listing")
        .updateOne(
          { _id: new ObjectId(listing.id) },
          { $unset: { endingSoonReminderAt: "" } },
        );
      await seed({ auctionEndsAt: new Date(now.getTime() + 7200000) });
      await seed({ auctionEndsAt: new Date(now.getTime() - 1000) });
      await seed({
        status: "UPCOMING",
        auctionEndsAt: new Date(now.getTime() + 10000),
      });
      const results = await Promise.all([
        queueEndingSoonReminders(now),
        queueEndingSoonReminders(now),
      ]);
      expect(results.reduce((sum, item) => sum + item.queued, 0)).toBe(1);
      const alerts = await connection.database
        .collection("Notification")
        .find({}, { promoteLongs: false })
        .toArray();
      expect(alerts.map((item) => item.userId.toHexString()).sort()).toEqual(
        [buyer.id, other.id].sort(),
      );
      expect(
        alerts.every(
          (item) =>
            item.eventKey === `ending-soon:${listing.id}` &&
            item.emailStatus === "PENDING",
        ),
      ).toBe(true);
      expect(await queueEndingSoonReminders(now)).toMatchObject({ queued: 0 });
    });

    it("rolls back the reminder marker when persistence fails", async () => {
      const now = new Date();
      const listing = await seed({
        auctionEndsAt: new Date(now.getTime() + 10000),
        watchersIds: [buyer.id],
      });
      await rejectWrites("Notification", async () => {
        expect(await queueEndingSoonReminders(now)).toMatchObject({
          failed: 1,
          queued: 0,
        });
        expect(
          (
            await connection.database
              .collection("Listing")
              .findOne(
                { _id: new ObjectId(listing.id) },
                { promoteLongs: false },
              )
          )?.endingSoonReminderAt,
        ).toBeNull();
        expect(state.trigger).not.toHaveBeenCalled();
      });
      expect(await queueEndingSoonReminders(now)).toMatchObject({ queued: 1 });
    });

    it("preserves notification read state and completed email delivery on event replay", async () => {
      const listing = await seed({ highestBidderId: other.id });
      const event = outbidNotifications(listing, {
        id: new ObjectId().toHexString(),
        userId: buyer.id,
        createdAt: new Date(),
      });
      await withNativeTransaction(
        (tx) => saveNotifications(tx, event),
        commandTransactionLimits,
      );
      const readAt = new Date();
      await connection.database
        .collection("Notification")
        .updateOne(
          { userId: new ObjectId(other.id) },
          {
            $set: {
              readAt,
              emailStatus: "SENT",
              emailAttempts: Long.fromNumber(2),
              emailProviderId: "sent-once",
            },
          },
        );
      await withNativeTransaction(
        (tx) => saveNotifications(tx, event),
        commandTransactionLimits,
      );
      expect(
        await connection.database
          .collection("Notification")
          .findOne({}, { promoteLongs: false }),
      ).toMatchObject({
        readAt,
        emailStatus: "SENT",
        emailAttempts: Long.fromNumber(2),
        emailProviderId: "sent-once",
      });
      expect(
        await connection.database.collection("Notification").countDocuments({}),
      ).toBe(1);
    });
  },
);
