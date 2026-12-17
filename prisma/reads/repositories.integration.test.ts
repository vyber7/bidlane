import { AsyncLocalStorage } from "node:async_hooks";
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
import { Long, ObjectId, type Document } from "mongodb";
import ConnectionString from "mongodb-connection-string-url";
import { createDatabaseV8, type DatabaseV8 } from "../v8/client";
import { createReadRepositories } from "./repositories";
import {
  createNativeRepositories,
  type NativeRepositories,
} from "../native/repositories";
import { ensureNativeIndexes } from "../native/indexes.mjs";
import type { AuthUser } from "../native/auth";
import type { Listing } from "@/domain/types/database";

const state = vi.hoisted(() => ({
  connection: undefined as DatabaseV8 | undefined,
  trigger: vi.fn(),
  save: vi.fn(),
}));
const sessions = new AsyncLocalStorage<{ user: { email: string } } | null>();
vi.mock("@/server/platform/prismadb-v8", () => ({
  getDatabaseV8: () => {
    if (!state.connection)
      throw new Error("Local read database is not initialized");
    return state.connection;
  },
}));
vi.mock("@/server/queries/getSession", () => ({
  getSession: async () => sessions.getStore() ?? null,
}));
vi.mock("@/server/platform/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/server/uploads/server-upload", () => ({ saveUploadedFile: state.save }));
import { makeListing } from "@/app/test/auction-fixtures";
import { canViewListing } from "@/domain/listing/listing-capabilities";
import { toPublicListing, toSellerListing } from "@/domain/listing/listing-codec";
import { getSellerProfile } from "@/server/listing/seller-profile";
import getBids from "@/server/queries/getBids";
import getSoldAuctions from "@/server/queries/getSoldAuctions";
import { buildBidSummaries } from "@/domain/account/bid-summaries";
import { buildShipments } from "@/domain/account/shipments";
import { transactionCompletion } from "@/domain/listing/transaction-completion";
import { GET as overview } from "@/app/api/admin/overview/route";
import { PATCH as edit } from "@/app/api/listing/[id]/route";
import { POST as upload } from "@/app/api/uploads/route";
import { POST as start } from "@/app/api/auction-start/route";
import { installServerTransport } from "@/server/realtime/server";

// Real-time updates reach the spy through the event channel's transport,
// with the same wire arguments Pusher receives.
installServerTransport({
  send: (channel, event, payload) => state.trigger(channel.name, event, payload),
  authorize: () => ({}),
});

const image = "https://res.cloudinary.com/demo/image/upload/read-fixture.jpg";
const request = (data: unknown) =>
  new Request("http://localhost/api/listing", {
    method: "POST",
    body: JSON.stringify(data),
  });
const url = process.env.NATIVE_TEST_DATABASE_URL;
describe.skipIf(!url)(
  "Prisma 8 read compatibility on a local replica set",
  () => {
    let connection: DatabaseV8,
      reads: ReturnType<typeof createReadRepositories>,
      native: NativeRepositories;
    let seller: AuthUser, buyer: AuthUser, other: AuthUser, admin: AuthUser;
    const fixtures = new Map<string, Listing>();
    const fixture = (id: string) => fixtures.get(id)!;
    beforeAll(async () => {
      const parsed = new ConnectionString(url!);
      if (
        parsed.hosts.length !== 1 ||
        !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) ||
        !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)
      )
        throw new Error(
          "Read tests require a loopback bidlane_test_native_ database",
        );
      parsed.pathname += "_reads";
      const localUrl = parsed.toString();
      connection = createDatabaseV8(localUrl);
      state.connection = connection;
      await connection.mongoClient.connect();
      await connection.database.dropDatabase();
      await ensureNativeIndexes(connection.database);
      reads = createReadRepositories(connection);
      native = createNativeRepositories(connection.database);
    }, 30_000);
    beforeEach(async () => {
      fixtures.clear();
      vi.clearAllMocks();
      state.trigger.mockResolvedValue(undefined);
      state.save.mockResolvedValue({ ok: true, url: image });
      for (const item of await connection.database.listCollections().toArray())
        await connection.database.collection(item.name).deleteMany({});
      vi.stubEnv("NEXTAUTH_SECRET", "local-read-test-secret");
      vi.stubEnv("NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME", "demo");
      seller = await native.users.create({
        email: "seller@example.com",
        name: "Seller Name",
        emailVerified: new Date(),
      });
      buyer = await native.users.create({
        email: "buyer@example.com",
        name: "Buyer Name",
        emailVerified: new Date(),
      });
      other = await native.users.create({
        email: "other@example.com",
        name: "Other Name",
        emailVerified: new Date(),
      });
      admin = await native.users.create({
        email: "admin@example.com",
        name: "Admin Name",
        emailVerified: new Date(),
      });
      await connection.database
        .collection("User")
        .updateOne(
          { _id: new ObjectId(admin.id) },
          { $set: { role: "ADMIN" } },
        );
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });
    afterAll(async () => {
      if (connection) {
        await connection.database.dropDatabase();
        await connection.close();
        state.connection = undefined;
      }
    }, 30_000);
    const asUser = <T>(user: AuthUser | null, fn: () => T): T =>
      sessions.run(user ? { user: { email: user.email! } } : null, fn);
    const listings = () => connection.database.collection("Listing");
    async function listing(overrides: Partial<Listing> = {}) {
      const data = makeListing({
        id: new ObjectId().toHexString(),
        userId: seller.id,
        highestBidderId: null,
        images: [image],
        ...overrides,
      });
      const { id, ...fields } = data;
      const document: Document = {
        ...fields,
        _id: new ObjectId(id),
        userId: new ObjectId(data.userId),
        highestBidderId: data.highestBidderId
          ? new ObjectId(data.highestBidderId)
          : null,
        futureSecret: "private listing metadata",
      };
      for (const key of [
        "year",
        "miles",
        "views",
        "reservePrice",
        "currentBid",
        "startingBid",
        "bidIncrement",
        "reviewRevision",
      ] as const)
        if (data[key] != null) document[key] = Long.fromNumber(data[key]);
      for (const key of [
        "seenIds",
        "watchersIds",
        "biddersIds",
        "commentsIds",
        "commenterIds",
      ] as const)
        document[key] = data[key].map((value) => new ObjectId(value));
      await listings().insertOne(document);
      fixtures.set(id, data);
      return id;
    }
    const update = (id: string, fields: Record<string, unknown>) =>
      listings().updateOne({ _id: new ObjectId(id) }, { $set: fields });
    async function bid(
      listingId: string,
      amount: number,
      user = buyer,
      createdAt = new Date(),
    ) {
      const id = new ObjectId();
      await connection.database
        .collection("Bid")
        .insertOne({
          _id: id,
          listingId: new ObjectId(listingId),
          userId: new ObjectId(user.id),
          amount: Long.fromNumber(amount),
          createdAt,
        });
      return {
        id: id.toHexString(),
        listingId,
        userId: user.id,
        amount,
        createdAt,
      };
    }
    it("limits analytics to the seller's Listings and counts actual bids, bidders and comments", async () => {
      const id = await listing({
        views: 10, watchersIds: [buyer.id], seenIds: [seller.id, buyer.id, other.id],
        reservePrice: 24000, reviewNote: "Private feedback",
      });
      const pending = await listing({ status: "UPCOMING", reviewStatus: "PENDING" });
      const unrelated = await listing({ userId: other.id, watchersIds: [seller.id] });
      await bid(id, 10000);
      await bid(id, 10500, other);
      await bid(id, 11000);
      await bid(unrelated, 11500);
      await native.comments.create({ listingId: id, userId: buyer.id, body: "Question" }, new Date());
      await native.comments.create({ listingId: id, userId: seller.id, body: "Reply" }, new Date());
      await native.comments.create({ listingId: unrelated, userId: buyer.id, body: "Other" }, new Date());

      const rows = await reads.sellers.analytics(seller.id);
      expect(rows).toHaveLength(2);
      expect(rows.find(row => row.id === id)).toMatchObject({
        views: 10, watchers: 1, bids: 3, bidders: 2, comments: 2, viewers: 2, engaged: 2,
      });
      expect(rows.find(row => row.id === pending)).toMatchObject({
        review: "Awaiting review", bids: 0, bidders: 0, comments: 0, engaged: 0,
      });
      const serialized = JSON.stringify(rows);
      for (const privateValue of [seller.id, buyer.id, other.id, "Private feedback", "Question", "reservePrice"])
        expect(serialized).not.toContain(privateValue);
      expect(await reads.sellers.analytics(buyer.id)).toEqual([]);
    });

    const correction = (id: string, revision = 3) =>
      asUser(seller, () =>
        edit(
          request({
            revision,
            // Each call is a new Correction, so it carries a fresh key.
            correctionKey: crypto.randomUUID(),
            data: {
              year: 2021,
              make: "Porsche",
              model: "911",
              miles: 250,
              location: "Miami",
              description: "Corrected",
              reservePrice: 12000,
              vin: "",
              vehicleRecords: [],
              transmission: "Manual",
              drivetrain: "Rear-wheel drive",
              titleStatus: "Clean",
              serviceHistory: "Known",
              modifications: "None",
              knownFlaws: "Paint chips",
              images: [image],
              userId: buyer.id,
              status: "LIVE",
              reviewStatus: "APPROVED",
            },
          }),
          { params: Promise.resolve({ id }) },
        ),
      );

    it("decodes independently seeded ObjectIds, BSON longs, JSON and dates without publishing extra fields", async () => {
      const id = await listing({
        watchersIds: [buyer.id],
        reservePrice: 20000,
        vehicleRecords: [
          {
            label: "History",
            url: "https://res.cloudinary.com/demo/image/upload/history.pdf",
          },
        ],
      });
      const stored = (await listings().findOne(
        { _id: new ObjectId(id) },
        { promoteLongs: false },
      ))!;
      expect(stored).toMatchObject({
        _id: new ObjectId(id),
        userId: new ObjectId(seller.id),
        year: Long.fromNumber(2020),
        miles: Long.fromNumber(10000),
        reservePrice: Long.fromNumber(20000),
        watchersIds: [new ObjectId(buyer.id)],
        vehicleRecords: fixture(id).vehicleRecords,
        createdAt: fixture(id).createdAt,
      });
      expect(await reads.listings.find(id)).toEqual(fixture(id));
      expect(await reads.listings.find(id)).not.toHaveProperty("futureSecret");
      const payload = toPublicListing(
        (await reads.listings.find(id))!,
        buyer.id,
      );
      expect(payload).toMatchObject({
        isWatching: true,
        watcherCount: 1,
        isNoReserve: false,
      });
      for (const key of [
        "reservePrice",
        "watchersIds",
        "biddersIds",
        "seenIds",
        "reviewNote",
        "futureSecret",
      ])
        expect(payload).not.toHaveProperty(key);
    });

    it.each(["missing", "null"])(
      "preserves the established read defaults for %s fields without materializing them",
      async (kind) => {
        const id = await listing();
        const fields = [
          "status",
          "views",
          "isFeatured",
          "images",
          "watchersIds",
          "biddersIds",
          "seenIds",
          "commentsIds",
          "commenterIds",
          "lastCommentAt",
          "updatedAt",
          "reviewStatus",
          "reviewRevision",
          "vin",
          "vehicleRecords",
        ];
        await listings().updateOne(
          { _id: new ObjectId(id) },
          kind === "missing"
            ? { $unset: Object.fromEntries(fields.map((key) => [key, ""])) }
            : { $set: Object.fromEntries(fields.map((key) => [key, null])) },
        );
        const before = await listings().findOne({ _id: new ObjectId(id) });
        expect(await reads.listings.find(id)).toEqual({
          ...fixture(id),
          status: "UPCOMING",
          views: 1,
          isFeatured: false,
          images: [],
          watchersIds: [],
          biddersIds: [],
          seenIds: [],
          commentsIds: [],
          commenterIds: [],
          lastCommentAt: null,
          updatedAt: null,
          reviewStatus: null,
          reviewRevision: 0,
          vin: null,
          vehicleRecords: null,
        });
        expect(await listings().findOne({ _id: new ObjectId(id) })).toEqual(
          before,
        );
      },
    );

    it("matches raw visibility filters and preserves listing access for owners and admins", async () => {
      const ids = await Promise.all([
        listing({ status: "LIVE" }),
        listing({ status: "ENDED" }),
        listing({ status: "UPCOMING", reviewStatus: "APPROVED" }),
        listing({ status: "UPCOMING", reviewStatus: "PENDING" }),
        listing({ status: "UPCOMING", reviewStatus: null }),
        listing({ status: "UPCOMING", reviewStatus: "CHANGES_REQUESTED" }),
      ]);
      const missingStatus = await listing({ reviewStatus: "APPROVED" });
      await listings().updateOne(
        { _id: new ObjectId(missingStatus) },
        { $unset: { status: "" } },
      );
      const actual = await reads.listings.public();
      // A Listing stored without a status reads as Upcoming.
      expect(actual.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual(
        [...ids.slice(0, 3), missingStatus]
          .map(fixture)
          .map((row) => (row.id === missingStatus ? { ...row, status: "UPCOMING" } : row))
          .sort((a, b) => a.id.localeCompare(b.id)),
      );
      const privateListing = (await reads.listings.find(ids[3]))!;
      expect(canViewListing(privateListing, null)).toBe(false);
      expect(canViewListing(privateListing, buyer)).toBe(false);
      expect(canViewListing(privateListing, seller)).toBe(true);
      expect(
        canViewListing(privateListing, { id: admin.id, role: "ADMIN" }),
      ).toBe(true);
      expect(await reads.listings.liveExcept(ids[1], 4)).toEqual([fixture(ids[0])]);
    });

    it("keeps the ten newest sold Auctions, includes a zero bid, and excludes null/missing bids", async () => {
      const ids = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          listing({
            status: "ENDED",
            result: "SOLD",
            currentBid: i * 1000,
            auctionEndsAt: new Date(2026, 0, i === 0 ? 13 : i + 1),
          }),
        ),
      );
      await listing({
        status: "ENDED",
        result: "RESERVE_NOT_MET",
        currentBid: 50000,
      });
      const missing = await listing({
        status: "ENDED",
        result: "SOLD",
        currentBid: null,
      });
      await listing({ status: "ENDED", result: "SOLD", currentBid: null });
      await listings().updateOne(
        { _id: new ObjectId(missing) },
        { $unset: { currentBid: "" } },
      );
      const expected = [ids[0], ...ids.slice(3).reverse()].map(fixture);
      expect(await reads.listings.sold(10)).toEqual(expected);
      expect(await getSoldAuctions()).toEqual(
        expected.map((row) => toPublicListing(row)),
      );
      expect(expected[0].currentBid).toBe(0);
    });

    it("loads only the owner's uploaded listings, including private submissions", async () => {
      const owned = await listing({
        userId: seller.id,
        status: "UPCOMING",
        reviewStatus: "PENDING",
      });
      await listing({ userId: buyer.id });
      const actual = await reads.listings.owned(seller.id);
      expect(actual).toEqual([fixture(owned)]);
      expect(actual).toHaveLength(1);
      expect(toSellerListing(actual[0], seller)).not.toHaveProperty("seenIds");
      expect(() => toSellerListing(actual[0], buyer)).toThrow(
        "Only the seller",
      );
    });

    it("preserves seller pagination, stable ObjectId ties, counts, and public account fields", async () => {
      const soldIds = await Promise.all(
        Array.from({ length: 25 }, () =>
          listing({ status: "ENDED", result: "SOLD", currentBid: 5000, reservePrice: 4500,
            highestBidderId: buyer.id, handoffFailedAt: new Date(), handoffFailureCategory: "paymentReversal" }),
        ),
      );
      await listing({
        status: "UPCOMING",
        reviewStatus: "PENDING",
        createdAt: new Date("2026-01-30"),
      });
      const liveIds = await Promise.all(
        Array.from({ length: 13 }, (_, index) =>
          listing({ status: "LIVE", createdAt: new Date(2026, 0, index + 1) }),
        ),
      );
      const approved = await listing({
        status: "UPCOMING",
        reviewStatus: "APPROVED",
        scheduleId: "planned",
        auctionStartsAt: new Date("2030-01-25"),
        createdAt: new Date("2026-01-25"),
      });
      await listing({ userId: buyer.id, status: "ENDED", result: "SOLD" });
      await connection.database
        .collection("User")
        .updateOne(
          { _id: new ObjectId(seller.id) },
          {
            $set: {
              hashedPassword: "private hash",
              futureSecret: "private account metadata",
            },
          },
        );
      const profile = (await getSellerProfile(seller.id, 2))!;
      expect(profile.salesCount).toBe(25);
      expect(profile.sales).toHaveLength(12);
      expect(profile.active).toHaveLength(12);
      expect(Object.keys(profile.seller).sort()).toEqual(
        ["id", "name", "image", "createdAt", "emailVerified"].sort(),
      );
      expect(profile.seller.emailVerified).toBe(true);
      const vehicle = (id: string) => {
        const row = fixture(id);
        return {
          id,
          year: row.year,
          make: row.make,
          model: row.model,
          location: row.location,
          status: row.status,
          result: row.result ?? null,
          startingBid: row.startingBid ?? null,
          currentBid: row.currentBid,
          isNoReserve: row.reservePrice === null,
          isReserveMet: row.status === "ENDED",
          coverImage: row.coverImage,
          scheduledStart: id === approved ? new Date("2030-01-25") : null,
          auctionEndsAt: row.auctionEndsAt,
        };
      };
      expect(profile.sales).toEqual(
        soldIds.sort().reverse().slice(12, 24).map(vehicle),
      );
      expect(profile.active).toEqual(
        [approved, ...liveIds.toReversed().slice(0, 11)].map(vehicle),
      );
      expect(JSON.stringify(profile)).not.toContain("private");
    });

    it("handles missing and legacy unverified sellers without exposing proof timestamps", async () => {
      expect(await getSellerProfile(new ObjectId().toHexString())).toBeNull();
      await connection.database
        .collection("User")
        .updateOne(
          { _id: new ObjectId(seller.id) },
          { $unset: { emailVerified: "" } },
        );
      expect((await getSellerProfile(seller.id))?.seller.emailVerified).toBe(
        false,
      );
      expect(await reads.sellers.identity(seller.id)).toEqual({
        name: seller.name,
        emailVerified: false,
      });
    });

    it("returns the latest ten bids across public listings even when a hidden listing has newer activity", async () => {
      const cover = "https://res.cloudinary.com/demo/image/upload/cover.jpg";
      const live = await listing({ model: "911", coverImage: cover });
      const ended = await listing({ model: "Cayman", status: "ENDED" });
      const hidden = await listing({ status: "UPCOMING", reviewStatus: "PENDING" });
      const expected = [];
      for (let day = 12; day >= 1; day--) {
        const listingId = day % 2 ? live : ended;
        const user = day % 2 ? buyer : other;
        const row = await bid(listingId, 14000 - day * 100, user, new Date(Date.UTC(2026, 0, day)));
        expected.push({
          id: row.id, amount: row.amount, bidderName: user.name, listingId,
          auctionTitle: listingId === live ? "2020 Porsche 911" : "2020 Porsche Cayman",
          coverImage: listingId === live ? cover : image,
        });
      }
      await bid(hidden, 20000, buyer, new Date("2026-02-01"));
      expect(await reads.bids.latestForListings(await reads.listings.public())).toEqual(expected.slice(0, 10));
    });

    it("loads bids in amount order and publishes only author names", async () => {
      const id = await listing();
      const first = await bid(id, 1000),
        second = await bid(id, 2000, other);
      expect(await getBids(id)).toEqual([
        { ...second, user: { name: other.name } },
        { ...first, user: { name: buyer.name } },
      ]);
      for (const item of await getBids(id))
        expect(Object.keys(item.user)).toEqual(["name"]);
      await connection.database
        .collection("User")
        .deleteOne({ _id: new ObjectId(other.id) });
      expect(await getBids(id)).toEqual([]);
    });

    it("preserves account bid aggregation and limits history to the authenticated account", async () => {
      const first = await listing({ highestBidderId: buyer.id }),
        second = await listing();
      const oldest = await bid(first, 2000, buyer, new Date("2026-01-01")),
        higher = await bid(first, 3000, buyer, new Date("2026-01-02")),
        latest = await bid(second, 1000, buyer, new Date("2026-01-03"));
      await bid(second, 9000, other);
      const actual = await reads.bids.forUser(buyer.id);
      expect(actual).toEqual([
        { ...latest, listing: fixture(second) },
        { ...higher, listing: fixture(first) },
        { ...oldest, listing: fixture(first) },
      ]);
      expect(buildBidSummaries(actual, buyer.id)).toMatchObject([
        {
          auction: { id: second },
          highestBid: 1000,
          bidCount: 1,
          lastBidAt: latest.createdAt.toISOString(),
        },
        {
          auction: { id: first, highestBidderId: buyer.id },
          highestBid: 3000,
          bidCount: 2,
          lastBidAt: higher.createdAt.toISOString(),
        },
      ]);
      expect(buildBidSummaries(actual, buyer.id)).toHaveLength(2);
      await connection.database
        .collection("Bid")
        .insertOne({
          _id: new ObjectId(),
          listingId: new ObjectId(),
          userId: new ObjectId(buyer.id),
          amount: Long.ONE,
          createdAt: new Date(),
        });
      await expect(reads.bids.forUser(buyer.id)).rejects.toThrow(
        "Bid listing not found",
      );
    });

    it.each(["seller", "buyer"])(
      "reveals sale contact details only for the %s's completed transactions",
      async (role) => {
        const id = await listing({
          status: "ENDED",
          result: "SOLD",
          currentBid: 15000,
          handoffFailedAt: new Date(),
          highestBidderId: buyer.id,
        });
        await listing({
          userId: other.id,
          status: "ENDED",
          result: "SOLD",
          highestBidderId: other.id,
        });
        await listing({
          status: "LIVE",
          result: "SOLD",
          highestBidderId: buyer.id,
        });
        await listing({
          status: "ENDED",
          result: "RESERVE_NOT_MET",
          highestBidderId: buyer.id,
        });
        const actor = role === "seller" ? seller : buyer;
        const actual = await reads.shipments.forUser(actor.id),
          expected = fixture(id);
        expect(buildShipments(actual, actor.id)).toEqual([
          {
            id,
            year: expected.year,
            make: expected.make,
            model: expected.model,
            location: expected.location,
            coverImage: expected.coverImage,
            price: 15000,
            soldAt: expected.auctionEndsAt!.toISOString(),
            role,
            contactName: role === "seller" ? "Buyer" : "Seller",
            contactEmail: role === "seller" ? buyer.email : seller.email,
            failed: true,
            completion: transactionCompletion(expected),
          },
        ]);
        expect(actual.map((row) => row.id)).toEqual([id]);
        expect(Object.keys(actual[0].user).sort()).toEqual(["email", "name"]);
        expect(Object.keys(actual[0].highestBidder!).sort()).toEqual([
          "email",
          "name",
        ]);
      },
    );

    it("keeps admin counts private and observes role revocation on the next request", async () => {
      await listing({ status: "LIVE" });
      await listing({ status: "UPCOMING", reviewStatus: "PENDING" });
      const response = await asUser(admin, () => overview(new Request("http://localhost/api/admin/overview")));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.json()).toMatchObject({
        users: 4,
        listings: 2,
        liveAuctions: 1,
      });
      await connection.database
        .collection("User")
        .updateOne({ _id: new ObjectId(admin.id) }, { $set: { role: "USER" } });
      expect((await asUser(admin, () => overview(new Request("http://localhost/api/admin/overview")))).status).toBe(403);
      expect((await asUser(null, () => overview(new Request("http://localhost/api/admin/overview")))).status).toBe(401);
    });

    it("enforces upload listing ownership and freezes media once bidding opens", async () => {
      const id = await listing({ status: "UPCOMING" });
      const send = (actor: AuthUser) => {
        const form = new FormData();
        form.set("kind", "RECORD");
        form.set("listingId", id);
        form.set("file", new File(["fixture"], "record.pdf"));
        return asUser(actor, () =>
          upload(
            new Request("http://localhost/api/uploads", {
              method: "POST",
              body: form,
            }),
          ),
        );
      };
      expect((await send(buyer)).status).toBe(404);
      expect(state.save).not.toHaveBeenCalled();
      expect((await send(seller)).status).toBe(201);
      expect(state.save).toHaveBeenCalledTimes(1);
      await update(id, { status: "LIVE" });
      expect((await send(seller)).status).toBe(409);
      expect(state.save).toHaveBeenCalledTimes(1);
    });

    it("atomically corrects complete listing content with BSON defaults and a new review revision", async () => {
      const id = await listing({
        status: "UPCOMING",
        reviewStatus: "APPROVED",
        reviewRevision: 3,
        watchersIds: [buyer.id],
      });
      expect((await correction(id)).status).toBe(200);
      const raw = (await listings().findOne(
        { _id: new ObjectId(id) },
        { promoteLongs: false },
      ))!;
      expect(raw).toMatchObject({
        year: Long.fromNumber(2021),
        miles: Long.fromNumber(250),
        reservePrice: Long.fromNumber(12000),
        status: "UPCOMING",
        userId: new ObjectId(seller.id),
        reviewStatus: "PENDING",
        reviewRevision: Long.fromNumber(4),
        reviewNote: null,
        vin: null,
        images: [image],
        watchersIds: [new ObjectId(buyer.id)],
      });
      expect(raw.updatedAt).toBeInstanceOf(Date);
      expect(raw.description).toBe("Corrected");
      expect((await correction(id)).status).toBe(409);
    });

    it("permits one of two concurrent corrections from the same revision", async () => {
      const id = await listing({
        status: "UPCOMING",
        reviewStatus: "APPROVED",
        reviewRevision: 3,
      });
      const results = await Promise.all([correction(id), correction(id)]);
      expect(results.map((item) => item.status).sort()).toEqual([200, 409]);
      expect((await native.listingAuthoring.find(id))?.reviewRevision).toBe(4);
    });

    it("leaves content and review state intact when persisting a correction fails", async () => {
      const id = await listing({
        status: "UPCOMING",
        reviewStatus: "APPROVED",
        reviewRevision: 3,
      });
      const before = await listings().findOne({ _id: new ObjectId(id) });
      await connection.database.command({
        collMod: "Listing",
        validator: { $expr: { $eq: [1, 0] } },
        validationLevel: "strict",
        validationAction: "error",
      });
      try {
        expect((await correction(id)).status).toBe(500);
      } finally {
        await connection.database.command({
          collMod: "Listing",
          validator: {},
        });
      }
      expect(await listings().findOne({ _id: new ObjectId(id) })).toEqual(
        before,
      );
    });

    it("does not overwrite a concurrent auction start with seller corrections", async () => {
      const id = await listing({
        status: "UPCOMING",
        reviewStatus: "APPROVED",
        reviewRevision: 3,
      });
      const results = await Promise.all([
        correction(id),
        asUser(seller, () =>
          start(
            request({
              listingId: id,
              startingBid: 1000,
              bidIncrement: 100,
              endTime: new Date(Date.now() + 3600_000).toISOString(),
            }),
          ),
        ),
      ]);
      expect(
        results.filter((item) => [200, 201].includes(item.status)),
      ).toHaveLength(1);
      expect(results.filter((item) => item.status === 409)).toHaveLength(1);
    });
  },
);
