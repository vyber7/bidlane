import { agreements } from "@/domain/account/marketplace-registration";
import type { Registration } from "./marketplace-registration";
import { decideSanction } from "@/server/listing/sanctions";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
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

const state = vi.hoisted(() => ({
  connection: undefined as DatabaseV8 | undefined,
  trigger: vi.fn(),
}));
const sessions = new AsyncLocalStorage<{ user: { email: string } } | null>();
vi.mock("@/server/platform/prismadb-v8", () => ({
  getDatabaseV8: () => {
    if (!state.connection)
      throw new Error("Local authoring database is not initialized");
    return state.connection;
  },
}));
vi.mock("@/server/queries/getSession", () => ({
  getSession: async () => sessions.getStore() ?? null,
}));
vi.mock("@/server/platform/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

import {
  createDraft as createOwnedDraft,
  updateDraft,
  deleteDraft,
  submitDraft,
  serializeDraft,
} from "@/server/listing/listing-submission";
import {
  getListingReview,
  getReviewQueue,
} from "@/server/listing/listing-review";
import {
  emptyDraftPayload,
  type DraftPayload,
} from "@/domain/schemas/listing-draft";
import { listingSchema } from "@/domain/schemas/listing";
import { POST as submit } from "@/app/api/new-listing/route";
import { POST as relist } from "@/app/api/listing/[id]/relist/route";
import { POST as review } from "@/app/api/admin/listings/[id]/review/route";
import { PATCH as correction } from "@/app/api/listing/[id]/route";
import { GET as gallery } from "@/app/api/cloudinary-images/route";
import { correctListing } from "@/server/listing/listing-correction";
import { POST as start, DELETE as cancel } from "@/app/api/auction-start/route";
import { installServerTransport } from "@/server/realtime/server";
import { sendNotificationEmails } from "@/server/notifications/notification-email-delivery";
import { installFakeEmail } from "@/server/email/testing";
import { EmailProviderError } from "@/server/email/email";
import { listingCapabilities } from "@/domain/listing/listing-capabilities";
import { isPublicListing } from "@/domain/listing/listing-review-rules";
import { decodeListing, reviewStatuses } from "@/domain/listing/listing-codec";
import { listingPredicates } from "./listing-guards";
import * as provider from "@/server/platform/native-repositories";

// Real-time updates reach the spy through the event channel's transport,
// with the same wire arguments Pusher receives.
installServerTransport({
  send: (channel, event, payload) =>
    state.trigger(channel.name, event, payload),
  authorize: () => ({}),
});

const image = "https://res.cloudinary.com/demo/image/upload/car.jpg";
const complete: DraftPayload = {
  ...emptyDraftPayload,
  details: {
    ...emptyDraftPayload.details,
    year: "2020",
    make: "Porsche",
    model: "911",
    miles: "1000",
    location: "Miami",
    description: "One owner",
    transmission: "Manual",
    drivetrain: "Rear-wheel drive",
    titleStatus: "Clean",
    serviceHistory: "None known",
    modifications: "None known",
    knownFlaws: "None known",
  },
  images: [image],
};
const validated = () =>
  listingSchema.parse({
    ...complete.details,
    images: complete.images,
    vehicleRecords: complete.vehicleRecords,
  });
const request = (body: unknown) =>
  new Request("http://localhost/api/listing", {
    method: "POST",
    body: JSON.stringify(body),
  });
const context = (id: string) => ({ params: Promise.resolve({ id }) });
/** Sends a Correction through the Listing PATCH route, as the Listing editor does. */
const correct = (
  user: AuthUser,
  id: string,
  revision: number,
  data: Partial<ReturnType<typeof validated>> = {},
  coverImage?: string,
  correctionKey: string = crypto.randomUUID(),
) =>
  asUser(user, () =>
    correction(request({ revision, correctionKey, data: { ...validated(), ...data }, coverImage }), context(id)),
  );
const asUser = <T>(user: AuthUser | null, operation: () => T): T =>
  sessions.run(user ? { user: { email: user.email! } } : null, operation);

const url = process.env.NATIVE_TEST_DATABASE_URL;
describe.skipIf(!url)(
  "native listing authoring on a local MongoDB replica set",
  () => {
    let connection: DatabaseV8, repositories: NativeRepositories;
    let seller: AuthUser, other: AuthUser, admin: AuthUser;
    const registrations = () => connection.database.collection<Registration>("MarketplaceRegistration");
    beforeAll(async () => {
      const parsed = new ConnectionString(url!);
      if (
        parsed.hosts.length !== 1 ||
        !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) ||
        !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)
      )
        throw new Error(
          "Authoring tests require a loopback bidlane_test_native_ database",
        );
      parsed.pathname += "_authoring";
      const localUrl = parsed.toString();
      connection = createDatabaseV8(localUrl);
      state.connection = connection;
      await connection.mongoClient.connect();
      await connection.database.dropDatabase();
      await ensureNativeIndexes(connection.database);
      repositories = createNativeRepositories(connection.database);
    }, 30_000);
    beforeEach(async () => {
      vi.clearAllMocks();
      state.trigger.mockResolvedValue(undefined);
      for (const collection of await connection.database
        .listCollections()
        .toArray())
        await connection.database.collection(collection.name).deleteMany({});
      vi.stubEnv("NEXTAUTH_SECRET", "local-authoring-test-secret");
      vi.stubEnv("NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME", "demo");
      seller = await repositories.users.create({
        email: "seller@example.com",
        name: "Seller",
        emailVerified: new Date(),
      });
      await registrations().insertOne({
        _id: seller.id, revision: randomUUID(), legalName: "Private Seller", phone: "+12025550127",
        phoneVerifiedAt: new Date(), sellerAgreementVersion: agreements.seller.version, sellerAcceptedAt: new Date(),
      });
      other = await repositories.users.create({
        email: "other@example.com",
        name: "Other",
        emailVerified: new Date(),
      });
      admin = await repositories.users.create({
        email: "admin@example.com",
        name: "Reviewer",
        emailVerified: new Date(),
      });
      await connection.database
        .collection("User")
        .updateOne(
          { _id: new ObjectId(admin.id) },
          { $set: { role: "ADMIN" } },
        );
      await repositories.assets.register({
        id: "fixture:photo",
        userId: seller.id,
        kind: "PHOTO",
        listingId: null,
        url: image,
        bytes: 1024,
        format: "jpg",
      });
    });
    afterEach(() => vi.unstubAllEnvs());
    afterAll(async () => {
      if (connection) {
        await connection.database.dropDatabase();
        await connection.close();
        state.connection = undefined;
      }
    }, 30_000);

    const createDraft = (
      payload = complete,
      id = new ObjectId().toHexString(),
      saveKey = randomUUID(),
      owner = seller,
    ) => createOwnedDraft(owner.id, { id, payload, saveKey });
    const savedDraft = async (payload = complete) => {
      const result = await createDraft(payload);
      if (!result.ok) throw new Error(`Draft refused: ${result.reason}`);
      return result.draft;
    };
    const submitted = async (id: string) => {
      const result = await submitDraft(seller, id, 1);
      if (!result.ok) throw new Error(`Submission refused: ${result.reason}`);
      return result.listingId;
    };
    const decide = (
      id: string,
      revision = 0,
      decision: "APPROVED" | "CHANGES_REQUESTED" = "APPROVED",
      actor = admin,
    ) =>
      asUser(actor, () =>
        review(
          request({
            revision,
            decision,
            reason:
              decision === "CHANGES_REQUESTED"
                ? "Add the missing records."
                : "",
          }),
          context(id),
        ),
      );
    const reviewQueue = async (page?: number) => {
      const result = await asUser(admin, () => getReviewQueue(page));
      if (!result.ok) throw new Error(`Review queue refused: ${result.reason}`);
      return result;
    };
    const reviewDetail = async (id: string) => {
      const result = await asUser(admin, () => getListingReview(id));
      if (!result.ok) throw new Error(`Review detail refused: ${result.reason}`);
      return result.listing;
    };
    const openAuction = (id: string) =>
      asUser(seller, () =>
        start(
          request({
            listingId: id,
            startingBid: 1000,
            bidIncrement: 100,
            endTime: new Date(Date.now() + 3600000).toISOString(),
          }),
        ),
      );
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

    it("keeps a scheduled Auction Upcoming until it opens and rejects invalid times without registration", async () => {
      await registrations().deleteOne({ _id: seller.id });
      const listing = await repositories.listingAuthoring.create(seller.id, validated(), new Date());
      const startTime = new Date(Date.now() + 3600000).toISOString();
      const endTime = new Date(Date.now() + 7200000).toISOString();
      const schedule = (owner = seller, at = startTime) => asUser(owner, () =>
        start(request({ listingId: listing.id, startingBid: 1000, bidIncrement: 50, startTime: at, endTime })),
      );
      expect((await schedule()).status).toBe(409);
      expect((await decide(listing.id)).status).toBe(200);
      expect((await schedule(other)).status).toBe(403);
      for (const at of [new Date(0).toISOString(), endTime, "2027-12-19T12:00"])
        expect((await schedule(seller, at)).status).toBe(400);
      expect((await schedule()).status).toBe(201);
      expect(await repositories.auctions.find(listing.id)).toMatchObject({
        status: "UPCOMING", auctionStartsAt: new Date(startTime), auctionEndsAt: new Date(endTime),
        startingBid: 1000, bidIncrement: 50, scheduleId: expect.any(String),
      });
      expect((await schedule()).status).toBe(409);
      expect(await repositories.notifications.list(seller.id, true, null)).toContainEqual(
        expect.objectContaining({ title: "Your auction is scheduled" }),
      );
      expect(state.trigger.mock.calls.some(([, event]) => event === "auction-started")).toBe(false);
    });

    it.each(["cancel", "changes", "correction", "now"])("handles a rescheduled auction followed by %s", async action => {
      const { id } = await repositories.listingAuthoring.create(seller.id, validated(), new Date());
      await decide(id);
      const terms = { listingId: id, startingBid: 0, bidIncrement: 1, endTime: Date.now() + 7200000 };
      const startTime = Date.now() + 3600000;
      const schedule = (scheduleId?: string, at = startTime) =>
        asUser(seller, () => start(request({ ...terms, scheduleId, startTime: at })));
      const original = (await (await schedule()).json()).scheduleId;
      expect((await (await schedule(original)).json()).scheduleId).toBe(original);
      const { scheduleId } = await (await schedule(original, startTime + 60000)).json();
      expect(scheduleId).toBeTruthy();
      expect(scheduleId).not.toBe(original);
      const remove = (actor: AuthUser, key: string) => asUser(actor, () => cancel(request({ listingId: id, scheduleId: key })));
      expect((await remove(other, scheduleId)).status).toBe(403);
      expect((await remove(seller, original)).status).toBe(409);
      if (action === "now") {
        expect((await asUser(seller, () => start(request({ ...terms, scheduleId })))).status).toBe(201);
        expect(await repositories.auctions.find(id)).toMatchObject({ status: "LIVE", scheduleId: null });
        return;
      }
      if (action === "cancel") expect((await remove(seller, scheduleId)).status).toBe(200);
      if (action === "changes") expect((await decide(id, 1, "CHANGES_REQUESTED")).status).toBe(200);
      if (action === "correction") expect((await correct(seller, id, 1, { miles: 1200 })).status).toBe(200);
      expect(await repositories.auctions.find(id)).toMatchObject({
        status: "UPCOMING", scheduleId: null, auctionStartsAt: null, auctionEndsAt: null, startingBid: null,
        reviewStatus: action === "cancel" ? "APPROVED" : action === "changes" ? "CHANGES_REQUESTED" : "PENDING",
      });
      expect(await repositories.notifications.list(seller.id, true, null)).toContainEqual(
        expect.objectContaining({ title: "Your auction schedule was cancelled" }),
      );
    });

    const relistingCases = [
      { source: "an Unsold Result", result: "RESERVE_NOT_MET" },
      { source: "a Failed handoff", result: "SOLD" },
    ] as const;
    const openRelisting = (id: string, actor: AuthUser | null = seller) =>
      asUser(actor, () => relist(request({}), context(id)));

    it("preserves a private Relisting Draft but blocks its Submission during a selling restriction", async () => {
      const { id } = await repositories.listingAuthoring.create(seller.id, validated(), new Date());
      await connection.database.collection("Listing").updateOne(
        { _id: new ObjectId(id) },
        {
          $set: {
            status: "ENDED",
            result: "SOLD",
            reviewStatus: "APPROVED",
            highestBidderId: new ObjectId(other.id),
            handoffFailedAt: new Date(),
            handoffFailureCategory: "paymentReversal",
          },
        },
      );
      await repositories.problemReports.submit(
        id,
        other.id,
        { number: 1, category: "pickup", description: "Missing" },
        new Date(),
      );
      const report = `${id}:${other.id}:1`;
      await repositories.problemReports.act(
        admin.id,
        { action: "resolve", revision: 0, id: report, resolution: "Done" },
        new Date(),
      );
      const input = {
        action: "restrict",
        scope: "selling",
        report,
        target: seller.id,
        grounds: "Reviewed",
        message: "Contact support",
        end: null,
        revision: null,
        schedules: [],
        confirmed: true,
      } as const;
      expect(await decideSanction(admin.id, { ...input, scope: "bidding" })).toEqual({ ok: true });
      const beforeRestriction = await savedDraft();
      const accepted = await submitted(beforeRestriction.id);
      const draft = await savedDraft();
      const [restriction, submission] = await Promise.all([
        decideSanction(admin.id, input),
        submitDraft(seller, draft.id, 1),
      ]);
      expect(restriction.ok).toBe(true);
      if (submission.ok) expect(await submitDraft(seller, draft.id, 1)).toEqual(submission);
      else expect(submission.reason).toBe("restricted");
      await registrations().deleteOne({ _id: seller.id });
      expect(await submitted(beforeRestriction.id)).toBe(accepted);
      const { draftId } = await (await openRelisting(id)).json();
      expect(draftId).toBeTruthy();
      expect(await submitDraft(seller, draftId, 1)).toMatchObject({ reason: "restricted" });
      expect(await repositories.drafts.owned(draftId, seller.id)).toMatchObject({ publishedListingId: null });
    });

    it.each(relistingCases)("opens one private Draft from $source, preserves edits on retry and submits a fresh Listing for Review", async ({ result }) => {
      const { id } = await repositories.listingAuthoring.create(seller.id, validated(), new Date());
      const listings = connection.database.collection("Listing");
      const original = { _id: new ObjectId(id) };
      const amount = Long.fromNumber(result === "SOLD" ? 12000 : 9000);
      const cover = image.replace("car.jpg", "cover.jpg");
      const receipt = image.replace("car.jpg", "service.pdf");
      for (const [url, kind, format] of [[cover, "PHOTO", "jpg"], [receipt, "RECORD", "pdf"]] as const) {
        await repositories.assets.register({ id: url, userId: seller.id, listingId: id, kind, url, bytes: 1024, format });
      }
      const records = [{ label: "Service", url: receipt }];
      await listings.updateOne(original, { $set: {
        status: "ENDED", result, reviewStatus: "APPROVED", reviewRevision: Long.ONE,
        ...(result === "SOLD" && {
          handoffFailedAt: new Date(), handoffFailureCategory: "paymentReversal",
          paymentBuyerConfirmedAt: new Date(), paymentSellerConfirmedAt: new Date(),
        }),
        currentBid: amount, reservePrice: Long.fromNumber(10000), highestBidderId: new ObjectId(other.id),
        images: [image, cover], coverImage: cover, vehicleRecords: records, vin: "TEST-123",
        watchersIds: [new ObjectId(other.id)], biddersIds: [new ObjectId(other.id)],
      } });
      const before = await listings.findOne(original);
      const bid = { listingId: original._id, userId: new ObjectId(other.id), amount };
      await connection.database.collection("Bid").insertOne(bid);

      expect(await repositories.drafts.list(seller.id)).toEqual([]);
      for (const actor of [other, admin]) expect((await openRelisting(id, actor)).status).toBe(404);
      const responses = await Promise.all([openRelisting(id), openRelisting(id)]);
      expect(responses.map(({ status }) => status)).toEqual([200, 200]);
      const [{ draftId, mediaSkipped }, retry] = await Promise.all(responses.map((response) => response.json()));
      expect(retry.draftId).toBe(draftId);
      expect(mediaSkipped).toBe(false);
      const drafts = await repositories.drafts.list(seller.id);
      expect(drafts).toHaveLength(1);
      const payload = serializeDraft(drafts[0]).payload;
      expect(payload).toEqual({
        ...complete, details: { ...complete.details, reservePrice: "10000", vin: "TEST-123" },
        images: [cover, image], vehicleRecords: records,
      });
      expect(await repositories.drafts.owned(draftId, other.id)).toBeNull();
      expect(await listings.countDocuments()).toBe(1);
      payload.details.reservePrice = "";
      payload.details.miles = "1500";
      expect(await updateDraft(seller.id, draftId, { revision: 1, saveKey: randomUUID(), payload })).toMatchObject({ ok: true });
      expect(await (await openRelisting(id)).json()).toMatchObject({ draftId });
      await registrations().updateOne({ _id: seller.id }, { $unset: { sellerAcceptedAt: "" } });
      expect(await submitDraft(seller, draftId, 2)).toMatchObject({ reason: "registration-required" });
      expect(await listings.countDocuments()).toBe(1);
      expect(await listings.findOne(original)).toEqual(before);
      await repositories.marketplaceRegistrations.accept(seller.id, "seller");
      const submission = await submitDraft(seller, draftId, 2);
      if (!submission.ok) throw new Error(submission.reason);
      const newId = submission.listingId;
      expect(newId).not.toBe(id);
      expect(decodeListing((await listings.findOne({ _id: new ObjectId(newId) }))!)).toMatchObject({
        status: "UPCOMING", reviewStatus: "PENDING", reviewRevision: 0, reviewNote: null,
        reservePrice: null, miles: 1500, images: [cover, image], coverImage: cover, vehicleRecords: records,
        result: null, currentBid: null, highestBidderId: null, startingBid: null, bidIncrement: null,
        auctionStartsAt: null, auctionEndsAt: null, watchersIds: [], biddersIds: [], commentsIds: [],
        handoffFailedAt: null, handoffFailureCategory: null,
        paymentBuyerConfirmedAt: null, paymentSellerConfirmedAt: null,
        paperworkBuyerConfirmedAt: null, paperworkSellerConfirmedAt: null,
        pickupBuyerConfirmedAt: null, pickupSellerConfirmedAt: null,
      });
      expect(await (await openRelisting(id)).json()).toMatchObject({ draftId, publishedListingId: newId });
      expect(await repositories.drafts.list(seller.id)).toEqual([]);
      expect(await listings.findOne(original)).toEqual(before);
      expect(await connection.database.collection("Bid").find().toArray()).toEqual([{ ...bid, amount: amount.toNumber() }]);
      expect((await decide(newId)).status).toBe(200);
    });

    it.each(relistingCases)("allows a fresh attempt after deletion and skips unregistered media for $source", async ({ result }) => {
      const { id } = await repositories.listingAuthoring.create(seller.id, validated(), new Date());
      await connection.database.collection("Listing").updateOne({ _id: new ObjectId(id) }, { $set: {
        status: "ENDED", result, images: [image, image.replace("car", "legacy")],
        ...(result === "SOLD" && {
          highestBidderId: new ObjectId(other.id), currentBid: Long.fromNumber(12000),
          handoffFailedAt: new Date(), handoffFailureCategory: "paymentReversal",
        }),
        vehicleRecords: [{ label: "Wrong purpose", url: image }],
      } });
      const { draftId, mediaSkipped } = await (await openRelisting(id)).json();
      expect(mediaSkipped).toBe(true);
      expect((await repositories.drafts.owned(draftId, seller.id))?.payload).toEqual(complete);
      expect(await deleteDraft(seller.id, draftId, 1)).toEqual({ ok: true });
      const next = await (await openRelisting(id)).json();
      expect(next.draftId).not.toBe(draftId);
      expect(await repositories.drafts.owned(draftId, seller.id)).toBeNull();
      expect(await repositories.drafts.list(seller.id)).toHaveLength(1);
    });

    it("keeps a Sold Auction ineligible with an open or resolved Problem report alone", async () => {
      const { id } = await repositories.listingAuthoring.create(seller.id, validated(), new Date());
      await connection.database.collection("Listing").updateOne({ _id: new ObjectId(id) }, { $set: {
        status: "ENDED", result: "SOLD", highestBidderId: new ObjectId(other.id), currentBid: Long.fromNumber(12000),
      } });
      const reports = repositories.problemReports;
      expect(await reports.submit(id, seller.id, {
        number: 1, category: "unpaid", description: "Payment missing.",
      }, new Date())).toMatchObject({ status: "open" });
      expect((await openRelisting(id)).status).toBe(404);
      expect(await reports.act(admin.id, {
        id: `${id}:${seller.id}:1`, revision: 0, action: "resolve", resolution: "Payment received.",
      }, new Date())).toMatchObject({ listingId: id });
      expect((await openRelisting(id)).status).toBe(404);
      expect(await repositories.drafts.list(seller.id)).toEqual([]);
    });

    it("only accepts the owner of an eligible Auction and takes no client vehicle data", async () => {
      const { id } = await repositories.listingAuthoring.create(seller.id, validated(), new Date());
      expect((await openRelisting(id, null)).status).toBe(401);
      expect((await openRelisting("bad")).status).toBe(400);
      expect((await openRelisting(new ObjectId().toHexString())).status).toBe(404);
      for (const [status, result] of [["UPCOMING", null], ["LIVE", null], ["ENDED", null], ["ENDED", "SOLD"], ["ENDED", "RESERVE_NOT_MET"]]) {
        await connection.database.collection("Listing").updateOne({ _id: new ObjectId(id) }, { $set: { status, result } });
        if (result !== "RESERVE_NOT_MET") expect((await openRelisting(id)).status).toBe(404);
      }
      for (const actor of [other, admin]) expect((await openRelisting(id, actor)).status).toBe(404);
      expect((await asUser(seller, () => relist(request({ images: [image] }), context(id)))).status).toBe(400);
      expect(await connection.database.collection("ListingDraft").countDocuments()).toBe(0);
    });

    it("persists incomplete drafts with BSON defaults and returns an explicit owner-free DTO", async () => {
      const draft = await savedDraft(emptyDraftPayload);
      expect(draft).toMatchObject({
        revision: 1,
        payload: emptyDraftPayload,
        publishedListingId: null,
      });
      expect(draft).not.toHaveProperty("userId");
      expect(draft).not.toHaveProperty("lastSaveKey");
      const raw = await connection.database
        .collection("ListingDraft")
        .findOne({ _id: new ObjectId(draft.id) }, { promoteLongs: false });
      expect(raw?.userId).toEqual(new ObjectId(seller.id));
      expect(Long.isLong(raw?.revision)).toBe(true);
      expect(raw?.deletedAt).toBeNull();
      expect(raw?.publishedListingId).toBeNull();
      expect(raw?.createdAt).toBeInstanceOf(Date);
      expect(
        await connection.database
          .collection("ListingDraft")
          .findOne({ _id: new ObjectId(draft.id) }, { promoteLongs: false }),
      ).toMatchObject({
        userId: new ObjectId(seller.id),
        revision: Long.fromNumber(1),
        payload: emptyDraftPayload,
      });
      expect(
        await connection.database.collection("Listing").countDocuments(),
      ).toBe(0);
    });

    it("replays concurrent identical creates and rejects another owner's use of the same ID", async () => {
      const id = new ObjectId().toHexString(),
        saveKey = randomUUID();
      const results = await Promise.all([
        createDraft(emptyDraftPayload, id, saveKey),
        createDraft(emptyDraftPayload, id, saveKey),
      ]);
      expect(results[0]).toEqual(results[1]);
      expect(
        await connection.database.collection("ListingDraft").countDocuments({}),
      ).toBe(1);
      expect(
        await createDraft(emptyDraftPayload, id, saveKey, other),
      ).toEqual({ ok: false, reason: "not-found" });
      expect(await repositories.drafts.owned(id, other.id)).toBeNull();
    });

    it("replays identical concurrent saves and rejects competing changes without losing a revision", async () => {
      const draft = await savedDraft(emptyDraftPayload);
      const payload = {
        ...emptyDraftPayload,
        details: { ...emptyDraftPayload.details, year: "not finished" },
      };
      const save = { revision: 1, saveKey: randomUUID(), payload };
      const results = await Promise.all([
        updateDraft(seller.id, draft.id, save),
        updateDraft(seller.id, draft.id, save),
      ]);
      for (const result of results)
        expect(result).toMatchObject({ ok: true, draft: { revision: 2 } });
      expect(
        await updateDraft(seller.id, draft.id, {
          ...save,
          payload: emptyDraftPayload,
        }),
      ).toEqual({ ok: false, reason: "stale" });
      const competing = await Promise.all([
        updateDraft(seller.id, draft.id, {
          revision: 2,
          saveKey: randomUUID(),
          payload: emptyDraftPayload,
        }),
        updateDraft(seller.id, draft.id, {
          revision: 2,
          saveKey: randomUUID(),
          payload: complete,
        }),
      ]);
      expect(competing.filter((item) => item.ok)).toHaveLength(1);
      expect(competing.find((item) => !item.ok)).toEqual({
        ok: false,
        reason: "stale",
      });
      expect(
        (await repositories.drafts.owned(draft.id, seller.id))?.revision,
      ).toBe(3);
    });

    it("keeps deletion tombstones and prevents retries from resurrecting private content", async () => {
      const id = new ObjectId().toHexString(),
        saveKey = randomUUID();
      await createDraft({ ...complete, step: 2 }, id, saveKey);
      expect(await deleteDraft(other.id, id, 1)).toEqual({
        ok: false,
        reason: "not-found",
      });
      expect(await deleteDraft(seller.id, id, 2)).toEqual({
        ok: false,
        reason: "stale",
      });
      expect(await deleteDraft(seller.id, id, 1)).toEqual({ ok: true });
      expect(await repositories.drafts.owned(id, seller.id)).toBeNull();
      const tombstone = (await repositories.drafts.find(id))!;
      expect(tombstone).toMatchObject({
        revision: 2,
        publishedListingId: null,
      });
      expect(tombstone.payload).toEqual({ deletedAtStep: 2 });
      expect(tombstone.deletedAt).toBeInstanceOf(Date);
      expect(() => serializeDraft(tombstone)).toThrow("Draft not found");
      expect(await createDraft({ ...complete, step: 2 }, id, saveKey)).toEqual({
        ok: false,
        reason: "deleted",
      });
    });

    it("excludes absent draft markers while accepting explicit-null markers", async () => {
      const draft = await savedDraft();
      await connection.database
        .collection("ListingDraft")
        .updateOne(
          { _id: new ObjectId(draft.id) },
          { $unset: { deletedAt: "" } },
        );
      expect(await repositories.drafts.owned(draft.id, seller.id)).toBeNull();
      expect(
        await connection.database
          .collection("ListingDraft")
          .findOne({
            _id: new ObjectId(draft.id),
            userId: new ObjectId(seller.id),
          }),
      ).not.toHaveProperty("deletedAt");
      expect(await repositories.drafts.list(seller.id)).toEqual([]);
    });

    it.each(["missing", "null"])(
      "preserves Prisma's read default for a %s draft revision without weakening write guards",
      async (kind) => {
        const draft = await savedDraft();
        await connection.database
          .collection("ListingDraft")
          .updateOne(
            { _id: new ObjectId(draft.id) },
            kind === "missing"
              ? { $unset: { revision: "" } }
              : { $set: { revision: null } },
          );
        expect(
          (await repositories.drafts.owned(draft.id, seller.id))?.revision,
        ).toBe(1);
        expect(
          (
            await connection.database
              .collection("ListingDraft")
              .findOne({ _id: new ObjectId(draft.id) }, { promoteLongs: false })
          )?.revision,
        ).toBe(kind === "missing" ? undefined : null);
        expect(
          await updateDraft(seller.id, draft.id, {
            revision: 1,
            saveKey: randomUUID(),
            payload: complete,
          }),
        ).toEqual({ ok: false, reason: "stale" });
      },
    );

    it("submits a validated Draft with complete BSON defaults and relation keys", async () => {
      const draft = await savedDraft();
      const listing = { id: await submitted(draft.id) };
      const raw = await connection.database
        .collection("Listing")
        .findOne({ _id: new ObjectId(listing.id) }, { promoteLongs: false });
      expect(raw).toMatchObject({
        status: "UPCOMING",
        reviewStatus: "PENDING",
        reviewNote: null,
        result: null,
        isFeatured: false,
        auctionStartsAt: null,
        auctionEndsAt: null,
        currentBid: null,
        highestBidderId: null,
        images: [image],
        coverImage: image,
        biddersIds: [],
        watchersIds: [],
        seenIds: [],
        commentsIds: [],
        commenterIds: [],
      });
      for (const key of ["year", "miles", "views", "reviewRevision"])
        expect(Long.isLong(raw?.[key])).toBe(true);
      expect(raw?.createdAt).toBeInstanceOf(Date);
      expect(raw?.updatedAt).toEqual(raw?.createdAt);
      expect(raw?.lastCommentAt).toEqual(raw?.createdAt);
      expect(
        await connection.database
          .collection("Listing")
          .findOne({ _id: new ObjectId(listing.id) }, { promoteLongs: false }),
      ).toMatchObject({
        userId: new ObjectId(seller.id),
        year: Long.fromNumber(2020),
        views: Long.fromNumber(1),
        reviewRevision: Long.fromNumber(0),
        reservePrice: null,
      });
      expect(
        await connection.database
          .collection("ListingDraft")
          .findOne({ _id: new ObjectId(draft.id) }, { promoteLongs: false }),
      ).toMatchObject({
        publishedListingId: new ObjectId(listing.id),
        revision: Long.fromNumber(1),
      });
      expect(raw).not.toHaveProperty("photoChecklist");
      expect(raw).not.toHaveProperty("step");
    });

    it("submits concurrent requests once and replays only the ID even after verification is revoked", async () => {
      const draft = await savedDraft();
      const results = await Promise.all([
        submitted(draft.id),
        submitted(draft.id),
      ]);
      expect(results[0]).toEqual(results[1]);
      expect(
        await connection.database.collection("Listing").countDocuments({}),
      ).toBe(1);
      await connection.database
        .collection("User")
        .updateOne(
          { _id: new ObjectId(seller.id) },
          { $set: { emailVerified: null } },
        );
      await connection.database
        .collection("Listing")
        .updateOne(
          { _id: new ObjectId(results[0]) },
          {
            $set: {
              status: "LIVE",
              watchersIds: [new ObjectId(other.id)],
              reservePrice: Long.fromNumber(9000),
              reviewNote: "Private feedback",
              futureSecret: "private",
            },
          },
        );
      const response = await asUser(seller, () =>
        submit(
          request({
            draftId: draft.id,
            revision: 1,
          }),
        ),
      );
      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({ id: results[0] });
      expect(await submitDraft(seller, draft.id, 2)).toEqual({
        ok: false,
        reason: "stale",
      });
      expect(
        await updateDraft(seller.id, draft.id, {
          revision: 1,
          saveKey: randomUUID(),
          payload: complete,
        }),
      ).toEqual({ ok: false, reason: "submitted" });
    });

    it("rolls back Listing creation if storing the Submission link fails", async () => {
      const draft = await savedDraft();
      await rejectWrites("ListingDraft", async () => {
        await expect(
          submitDraft(seller, draft.id, 1),
        ).rejects.toMatchObject({ code: 121 });
        expect(
          await connection.database.collection("Listing").countDocuments({}),
        ).toBe(0);
        expect(
          (await repositories.drafts.owned(draft.id, seller.id))
            ?.publishedListingId,
        ).toBeNull();
      });
      expect(await submitDraft(seller, draft.id, 1)).toMatchObject({
        ok: true,
      });
    });

    it("rolls back the created Listing when Submission is refused because the Draft changed", async () => {
      const draft = await savedDraft();
      const original = provider.withNativeTransaction;
      // The Listing is created, then the revision guard finds the Draft moved on.
      const spy = vi.spyOn(provider, "withNativeTransaction").mockImplementation((operation, options) =>
        original(async (tx) => {
          tx.drafts.markSubmitted = async () => ({ count: 0 });
          return operation(tx);
        }, options),
      );
      try {
        expect(await submitDraft(seller, draft.id, 1)).toEqual({ ok: false, reason: "stale" });
      } finally {
        spy.mockRestore();
      }
      expect(await connection.database.collection("Listing").countDocuments({})).toBe(0);
      expect((await repositories.drafts.owned(draft.id, seller.id))?.publishedListingId).toBeNull();
      expect(await submitDraft(seller, draft.id, 1)).toMatchObject({ ok: true });
    });

    it("answers a contended Submission as busy without creating a Listing, and commits it on retry", async () => {
      const draft = await savedDraft();
      const session = connection.mongoClient.startSession();
      try {
        session.startTransaction();
        await connection.database
          .collection("ListingDraft")
          .updateOne({ _id: new ObjectId(draft.id) }, { $set: { lockedBy: "competitor" } }, { session });
        expect(await submitDraft(seller, draft.id, 1)).toEqual({ ok: false, reason: "busy" });
      } finally {
        await session.abortTransaction().catch(() => {});
        await session.endSession();
      }
      expect(await connection.database.collection("Listing").countDocuments({})).toBe(0);
      const outcome = await submitDraft(seller, draft.id, 1);
      if (!outcome.ok) throw new Error(`Submission refused: ${outcome.reason}`);
      // By the time Submission answers, its Listing and link are committed.
      expect(await repositories.listingAuthoring.ownedListing(outcome.listingId, seller.id)).not.toBeNull();
      expect((await repositories.drafts.owned(draft.id, seller.id))?.publishedListingId).toBe(outcome.listingId);
    });

    it("refuses direct Submission without seller registration and keeps the Draft editable", async () => {
      const draft = await savedDraft();
      await registrations().deleteOne({ _id: seller.id });
      const attempt = (actor: AuthUser | null, revision = 1) =>
        asUser(actor, () => submit(request({ draftId: draft.id, revision })));
      expect((await attempt(null)).status).toBe(401);
      expect((await attempt(other)).status).toBe(404);
      expect((await attempt(seller, 2)).status).toBe(409);
      const refusal = await attempt(seller);
      expect(refusal.status).toBe(403);
      expect(await refusal.json()).toEqual({ error: "Complete seller registration in Account → Profile before submitting a listing.", code: "registration-required" });
      expect((await reviewQueue()).listings).toHaveLength(0);
      expect(await connection.database.collection("Listing").countDocuments()).toBe(0);
      expect(await connection.database.collection("Notification").countDocuments()).toBe(0);
      expect(state.trigger).not.toHaveBeenCalled();
      expect(await updateDraft(seller.id, draft.id, {
        revision: 1, saveKey: randomUUID(),
        payload: { ...complete, details: { ...complete.details, miles: "1700" } },
      })).toMatchObject({ ok: true, draft: { revision: 2 } });
    });

    it.each([
      { legalName: "  " },
      { phone: "" },
      { phoneVerifiedAt: null },
      { sellerAgreementVersion: "old" },
    ])("refuses Submission despite bidding agreement acceptance with incomplete seller requirements %j", async change => {
      await registrations().updateOne({ _id: seller.id }, { $set: { ...change, bidderAgreementVersion: agreements.bidder.version, bidderAcceptedAt: new Date() } });
      const draft = await savedDraft();
      expect(await submitDraft(seller, draft.id, 1)).toMatchObject({ reason: "registration-required" });
      expect((await reviewQueue()).listings).toHaveLength(0);
    });

    it("serializes Submission with a concurrent phone change and rejects the stale tab on retry", async () => {
      const draft = await savedDraft();
      const session = connection.mongoClient.startSession();
      try {
        session.startTransaction();
        const records = createNativeRepositories(connection.database, session).marketplaceRegistrations;
        const current = await records.find(seller.id);
        const changed = await records.saveDetails(seller.id, current!.revision, "Private Seller", "+12025550128");
        expect(changed?.phone).toBe("+12025550128");
        expect(await submitDraft(seller, draft.id, 1)).toEqual({ ok: false, reason: "busy" });
        await session.commitTransaction();
      } finally {
        await session.endSession();
      }
      const response = await asUser(seller, () => submit(request({ draftId: draft.id, revision: 1 })));
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: expect.stringContaining("seller registration") });
      expect(await connection.database.collection("Listing").countDocuments()).toBe(0);
      expect(await repositories.drafts.owned(draft.id, seller.id)).toMatchObject({ publishedListingId: null });
    });

    it("cuts over saved Drafts independently from bidding and replays earlier Submissions", async () => {
      await registrations().updateOne({ _id: seller.id }, { $set: { sellerAgreementVersion: "old" } });
      vi.stubEnv("SELLER_REGISTRATION_MODE", "preview");
      const saved = await savedDraft();
      const early = await savedDraft();
      const id = await submitted(early.id);
      vi.stubEnv("SELLER_REGISTRATION_MODE", undefined);
      vi.stubEnv("BIDDER_REGISTRATION_MODE", "preview");
      expect(await submitted(early.id)).toBe(id);
      expect(await submitDraft(seller, saved.id, 1)).toMatchObject({ reason: "registration-required" });
      expect((await correct(seller, id, 0, { miles: 1200 })).status).toBe(200);
      expect((await decide(id, 1)).status).toBe(200);
      expect((await openAuction(id)).status).toBe(201);
      await repositories.marketplaceRegistrations.accept(seller.id, "seller");
      vi.stubEnv("TWILIO_AUTH_TOKEN", "");
      const fresh = await submitted(saved.id);
      expect((await reviewQueue()).listings.map(item => item.id)).toEqual([fresh]);
      const notifications = await repositories.notifications.list(seller.id, false, null);
      expect(JSON.stringify([notifications, state.trigger.mock.calls])).not.toMatch(/Private Seller|12025550127|sellerAgreementVersion|sellerAcceptedAt/);
    });

    it("does not submit stale, incomplete, unverified, or other-owner Drafts", async () => {
      const draft = await savedDraft(emptyDraftPayload);
      expect(await submitDraft(seller, draft.id, 1)).toMatchObject({
        ok: false,
        reason: "incomplete",
      });
      expect(await submitDraft(seller, draft.id, 2)).toEqual({
        ok: false,
        reason: "stale",
      });
      expect(await submitDraft(other, draft.id, 1)).toEqual({
        ok: false,
        reason: "not-found",
      });
      const full = await savedDraft();
      expect(
        await submitDraft({ ...seller, emailVerified: null }, full.id, 1),
      ).toEqual({ ok: false, reason: "unverified" });
      expect(
        await connection.database.collection("Listing").countDocuments({}),
      ).toBe(0);
    });

    it("arbitrates Submission against an edit or deletion without orphan Listings", async () => {
      for (const action of ["save", "delete"] as const) {
        const draft = await savedDraft();
        const outcomes = await Promise.allSettled([
          submitDraft(seller, draft.id, 1),
          action === "save"
            ? updateDraft(seller.id, draft.id, {
                revision: 1,
                saveKey: randomUUID(),
                payload: complete,
              })
            : deleteDraft(seller.id, draft.id, 1),
        ]);
        expect(
          outcomes.filter(
            (item) => item.status === "fulfilled" && item.value.ok,
          ),
        ).toHaveLength(1);
        const saved = (await repositories.drafts.find(draft.id))!;
        if (saved.publishedListingId)
          expect(
            await repositories.listingAuthoring.ownedListing(
              saved.publishedListingId,
              seller.id,
            ),
          ).not.toBeNull();
      }
      const linked = (
        await connection.database
          .collection("ListingDraft")
          .find({}, { promoteLongs: false })
          .toArray()
      ).filter((item) => item.publishedListingId);
      expect(
        await connection.database.collection("Listing").countDocuments({}),
      ).toBe(linked.length);
    });

    it("reads a historical BSON Draft and submits its stored snapshot", async () => {
      const id = new ObjectId().toHexString();
      const now = new Date();
      await connection.database
        .collection("ListingDraft")
        .insertOne({
          _id: new ObjectId(id),
          userId: new ObjectId(seller.id),
          payload: complete,
          revision: Long.ONE,
          lastSaveKey: randomUUID(),
          publishedListingId: null,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        });
      expect(
        serializeDraft((await repositories.drafts.owned(id, seller.id))!)
          .payload,
      ).toEqual(complete);
      expect(await submitDraft(seller, id, 1)).toMatchObject({ ok: true });
    });

    it("rejects listing data sent without a Draft and starts a submitted Draft Awaiting review", async () => {
      const direct = await asUser(seller, () =>
        submit(
          request({
            data: {
              ...validated(),
              reviewStatus: "APPROVED",
              reviewRevision: 99,
              status: "LIVE",
              userId: other.id,
              views: 999,
            },
          }),
        ),
      );
      expect(direct.status).toBe(400);
      expect(
        await connection.database.collection("Listing").countDocuments({}),
      ).toBe(0);

      const draft = await savedDraft();
      const response = await asUser(seller, () =>
        submit(request({ draftId: draft.id, revision: draft.revision })),
      );
      expect(response.status).toBe(201);
      const { id } = await response.json();
      expect(
        await connection.database
          .collection("Listing")
          .findOne({ _id: new ObjectId(id) }, { promoteLongs: false }),
      ).toMatchObject({
        userId: new ObjectId(seller.id),
        status: "UPCOMING",
        reviewStatus: "PENDING",
        reviewRevision: Long.fromNumber(0),
      });
    });

    it.each(["missing", "null", "zero"])(
      "reviews listings with %s legacy fields and stores a BSON audit",
      async (kind) => {
        const listing = await repositories.listingAuthoring.create(
          seller.id,
          validated(),
          new Date(),
        );
        if (kind !== "zero")
          await connection.database
            .collection("Listing")
            .updateOne(
              { _id: new ObjectId(listing.id) },
              kind === "missing"
                ? { $unset: { status: "", reviewRevision: "" } }
                : { $set: { status: null, reviewRevision: null } },
            );
        expect((await decide(listing.id)).status).toBe(200);
        expect(
          await connection.database
            .collection("Listing")
            .findOne(
              { _id: new ObjectId(listing.id) },
              { promoteLongs: false },
            ),
        ).toMatchObject({
          reviewStatus: "APPROVED",
          reviewRevision: Long.fromNumber(1),
        });
        const raw = await connection.database
          .collection("ListingReview")
          .findOne({}, { promoteLongs: false });
        expect(raw?.reviewerId).toEqual(new ObjectId(admin.id));
        expect(raw?.listingId).toEqual(new ObjectId(listing.id));
        expect(Long.isLong(raw?.revision)).toBe(true);
        expect(
          await connection.database
            .collection("ListingReview")
            .findOne({}, { promoteLongs: false }),
        ).toMatchObject({
          decision: "APPROVED",
          revision: Long.fromNumber(1),
          reviewerName: "Reviewer",
          reason: null,
        });
      },
    );

    it("rolls back the decision and audit if the seller Notification cannot be stored", async () => {
      const listing = await repositories.listingAuthoring.create(seller.id, validated(), new Date());
      await rejectWrites("Notification", async () => {
        expect((await decide(listing.id)).status).toBe(500);
      });
      expect(await repositories.listingAuthoring.find(listing.id)).toMatchObject({ reviewStatus: "PENDING", reviewRevision: 0 });
      expect(await connection.database.collection("ListingReview").countDocuments()).toBe(0);
      expect(state.trigger).not.toHaveBeenCalled();
    });

    it("emails only the latest Review and respects the seller’s opt-out without losing inbox history", async () => {
      const listing = await repositories.listingAuthoring.create(seller.id, validated(), new Date());
      const email = installFakeEmail();
      vi.stubEnv("NEXTAUTH_URL", "https://bidlane.example");
      try {
        expect((await decide(listing.id, 0, "CHANGES_REQUESTED")).status).toBe(200);
        const [feedback] = await repositories.notifications.list(seller.id, true, null);
        expect(feedback).toMatchObject({ kind: "review", href: `/listing/${listing.id}#listing-review` });
        expect(await repositories.notifications.count(admin.id)).toBe(0);
        expect(state.trigger).toHaveBeenCalledExactlyOnceWith(`private-user-${seller.id}`, "notifications-changed", {});
        email.failNext(new EmailProviderError("network_error", true));
        expect(await sendNotificationEmails()).toMatchObject({ retried: 1 });
        expect(email.attempted[0].message.text).not.toContain("Add the missing records.");
        await connection.database.collection("Notification").updateOne(
          { _id: new ObjectId(feedback.id) }, { $set: { emailNextAttemptAt: new Date(0) } },
        );
        expect((await decide(listing.id, 1)).status).toBe(200);
        expect(await sendNotificationEmails()).toMatchObject({ skipped: 1, sent: 1 });
        expect(email.sent[0]).toMatchObject({
          idempotencyKey: expect.stringMatching(/^listing-review\//),
          message: { to: [seller.email], subject: "Your listing was approved — 2020 Porsche 911" },
        });
        expect((await decide(listing.id, 2, "CHANGES_REQUESTED")).status).toBe(200);
        await repositories.users.updatePreferences(seller.id, { reviewEmailsEnabled: false });
        expect(await repositories.users.preferences(seller.id)).toMatchObject({ reviewEmailsEnabled: false });
        expect(await sendNotificationEmails()).toMatchObject({ skipped: 1, sent: 0 });
        expect(email.attempted).toHaveLength(2);
        expect(await repositories.notifications.unreadCount(seller.id)).toBe(3);
      } finally {
        email.uninstall();
      }
    });

    it("rolls back approval when its audit cannot be stored and denies revoked administrators", async () => {
      const listing = await repositories.listingAuthoring.create(
        seller.id,
        validated(),
        new Date(),
      );
      await rejectWrites("ListingReview", async () => {
        expect((await decide(listing.id)).status).toBe(500);
        expect(
          await connection.database
            .collection("Listing")
            .findOne(
              { _id: new ObjectId(listing.id) },
              { promoteLongs: false },
            ),
        ).toMatchObject({
          reviewStatus: "PENDING",
          reviewRevision: Long.fromNumber(0),
        });
        expect(
          await connection.database
            .collection("ListingReview")
            .countDocuments({}),
        ).toBe(0);
      });
      await connection.database
        .collection("User")
        .updateOne({ _id: new ObjectId(admin.id) }, { $set: { role: "USER" } });
      expect((await decide(listing.id)).status).toBe(403);
      expect(await asUser(admin, () => getReviewQueue())).toEqual({
        ok: false,
        reason: "not-admin",
      });
    });

    it("records one decision when administrators compete for the same revision", async () => {
      const listing = await repositories.listingAuthoring.create(
        seller.id,
        validated(),
        new Date(),
      );
      const results = await Promise.all([
        decide(listing.id),
        decide(listing.id, 0, "CHANGES_REQUESTED"),
      ]);
      expect(results.map((item) => item.status).sort()).toEqual([200, 409]);
      expect(await repositories.notifications.count(seller.id)).toBe(1);
      expect(state.trigger).toHaveBeenCalledOnce();
      expect(
        await connection.database
          .collection("ListingReview")
          .countDocuments({}),
      ).toBe(1);
      expect(
        (await repositories.listingAuthoring.find(listing.id))?.reviewRevision,
      ).toBe(1);
    });

    it("invalidates approval for a Correction of photos, cover and records and freezes Corrections after auction start", async () => {
      const listing = await repositories.listingAuthoring.create(
        seller.id,
        validated(),
        new Date(),
      );
      expect((await decide(listing.id)).status).toBe(200);
      const coverUrl = `https://res.cloudinary.com/demo/image/upload/listing-${listing.id}/cover.jpg`;
      await repositories.assets.register({
        id: "fixture:cover",
        userId: seller.id,
        listingId: listing.id,
        kind: "PHOTO",
        url: coverUrl,
        bytes: 10,
        format: "jpg",
      });
      const corrected = await correct(
        seller,
        listing.id,
        1,
        { images: [image, coverUrl], vin: "BCNR33-012345", vehicleRecords: [] },
        coverUrl,
      );
      expect(corrected.status).toBe(200);
      await expect(corrected.json()).resolves.toEqual({
        saved: true,
        reviewStatus: "PENDING",
        reviewRevision: 2,
      });
      expect(
        await connection.database
          .collection("Listing")
          .findOne({ _id: new ObjectId(listing.id) }, { promoteLongs: false }),
      ).toMatchObject({
        reviewStatus: "PENDING",
        reviewRevision: Long.fromNumber(2),
        coverImage: coverUrl,
        images: [image, coverUrl],
        vin: "BCNR33-012345",
      });
      expect((await decide(listing.id, 1)).status).toBe(409);
      expect((await openAuction(listing.id)).status).toBe(409);
      expect((await decide(listing.id, 2)).status).toBe(200);
      expect((await openAuction(listing.id)).status).toBe(201);
      const frozen = await correct(seller, listing.id, 3, { images: [image] });
      expect(frozen.status).toBe(409);
      await expect(frozen.json()).resolves.toEqual({
        error: "Listings cannot be edited after bidding opens.",
      });
    });

    it.each(["missing", "null"] as const)(
      "returns an Approved Listing with %s legacy fields to Awaiting review on Correction",
      async (kind) => {
        const listing = await repositories.listingAuthoring.create(
          seller.id,
          validated(),
          new Date(),
        );
        await connection.database.collection("Listing").updateOne(
          { _id: new ObjectId(listing.id) },
          {
            $set: {
              reviewStatus: "APPROVED",
              reviewNote: "Previously approved",
              ...(kind === "null" && { status: null, reviewRevision: null }),
            },
            ...(kind === "missing" && { $unset: { status: "", reviewRevision: "" } }),
          },
        );

        const edited = await correctListing(
          { listingId: listing.id, sellerId: seller.id },
          { revision: 0, correctionKey: crypto.randomUUID(), data: { ...validated(), miles: 1200 } },
        );
        expect(edited).toEqual({ ok: true, reviewStatus: "PENDING", reviewRevision: 1 });
        expect(await reviewDetail(listing.id)).toMatchObject({
          miles: 1200,
          reviewNote: null,
          reviewStatus: "PENDING",
          reviewRevision: 1,
          phase: "upcoming",
          canReview: true,
        });
        expect((await decide(listing.id, 0)).status).toBe(409);
        expect((await openAuction(listing.id)).status).toBe(409);
      },
    );

    it("returns a Listing to Awaiting review after each Correction and hides its gallery until approved again", async () => {
      const listing = await repositories.listingAuthoring.create(
        seller.id,
        validated(),
        new Date(),
      );
      const detail = image.replace("car.jpg", "detail.jpg");
      await repositories.assets.register({
        id: "fixture:detail",
        userId: seller.id,
        listingId: listing.id,
        kind: "PHOTO",
        url: detail,
        bytes: 10,
        format: "jpg",
      });
      const target = { listingId: listing.id, sellerId: seller.id };
      expect((await decide(listing.id, 0, "CHANGES_REQUESTED")).status).toBe(200);
      expect(
        await correctListing(target, {
          revision: 1,
          correctionKey: crypto.randomUUID(),
          data: { ...validated(), miles: 1200, reservePrice: 50000, vin: "BCNR33-012345", images: [image, detail] },
          coverImage: detail,
        }),
      ).toEqual({ ok: true, reviewStatus: "PENDING", reviewRevision: 2 });
      expect(
        await connection.database
          .collection("Listing")
          .findOne({ _id: new ObjectId(listing.id) }, { promoteLongs: false }),
      ).toMatchObject({
        reviewStatus: "PENDING",
        reviewNote: null,
        reviewRevision: Long.fromNumber(2),
        miles: Long.fromNumber(1200),
        reservePrice: Long.fromNumber(50000),
        year: Long.fromNumber(2020),
        vin: "BCNR33-012345",
        images: [image, detail],
        coverImage: detail,
      });
      expect((await decide(listing.id, 2)).status).toBe(200);
      const galleryRequest = () =>
        new Request(
          `http://localhost/api/cloudinary-images?folder=listing-${listing.id}`,
        );
      expect((await asUser(null, () => gallery(galleryRequest()))).status).toBe(200);
      expect(
        await correctListing(target, { revision: 3, correctionKey: crypto.randomUUID(), data: validated() }),
      ).toEqual({ ok: true, reviewStatus: "PENDING", reviewRevision: 4 });
      expect((await asUser(null, () => gallery(galleryRequest()))).status).toBe(404);
    });

    it("prevents approval and auction start from racing past the same revision", async () => {
      const listing = await repositories.listingAuthoring.create(
        seller.id,
        validated(),
        new Date(),
      );
      await connection.database.collection("Listing").updateOne(
        { _id: new ObjectId(listing.id) },
        { $set: { status: null } },
      );
      expect((await decide(listing.id)).status).toBe(200);
      const results = await Promise.all([
        openAuction(listing.id),
        decide(listing.id, 1, "CHANGES_REQUESTED"),
      ]);
      const record = (await repositories.listingAuthoring.find(listing.id))!;
      if (record.status === "LIVE") {
        expect(results.map((item) => item.status)).toEqual([201, 409]);
        expect(record.reviewStatus).toBe("APPROVED");
        expect(
          await connection.database
            .collection("ListingReview")
            .countDocuments({}),
        ).toBe(1);
      } else {
        expect(results.map((item) => item.status)).toEqual([409, 200]);
        expect(record.reviewStatus).toBe("CHANGES_REQUESTED");
        expect(
          await connection.database
            .collection("ListingReview")
            .countDocuments({}),
        ).toBe(2);
      }
    });

    it("cannot leave a successful seller edit approved by a stale concurrent review", async () => {
      const listing = await repositories.listingAuthoring.create(
        seller.id,
        validated(),
        new Date(),
      );
      await connection.database.collection("Listing").updateOne(
        { _id: new ObjectId(listing.id) },
        { $unset: { status: "", reviewRevision: "" } },
      );
      const [edited, reviewed] = await Promise.all([
        correct(seller, listing.id, 0, { vin: "BCNR33-012345" }),
        decide(listing.id),
      ]);
      expect([200, 409]).toContain(edited.status);
      expect([200, 409]).toContain(reviewed.status);
      const record = (await repositories.listingAuthoring.find(listing.id))!;
      if (edited.status === 200)
        expect(record).toMatchObject({
          reviewStatus: "PENDING",
          vin: "BCNR33-012345",
        });
      else expect(record.reviewStatus).toBe("APPROVED");
    });

    it("opens bidding or saves a competing Correction on the Approved revision", async () => {
      const listing = await repositories.listingAuthoring.create(
        seller.id,
        validated(),
        new Date(),
      );
      await connection.database.collection("Listing").updateOne(
        { _id: new ObjectId(listing.id) },
        { $unset: { status: "", reviewRevision: "" }, $set: { reviewStatus: "APPROVED" } },
      );
      const [opened, corrected] = await Promise.allSettled([
        openAuction(listing.id),
        correctListing(
          { listingId: listing.id, sellerId: seller.id },
          { revision: 0, correctionKey: crypto.randomUUID(), data: { ...validated(), miles: 1200 } },
        ),
      ]);
      expect(opened.status).toBe("fulfilled");
      if (opened.status === "rejected") throw opened.reason;
      const detail = await reviewDetail(listing.id);
      if (opened.value.status === 201) {
        expect(corrected).toMatchObject({ status: "fulfilled", value: { ok: false } });
        expect(detail).toMatchObject({
          phase: "open", canReview: false, miles: 1000, reviewStatus: "APPROVED", reviewRevision: 0,
        });
      } else {
        expect(opened.value.status).toBe(409);
        expect(corrected).toMatchObject({ status: "fulfilled", value: { ok: true } });
        expect(detail).toMatchObject({
          phase: "upcoming", canReview: true, miles: 1200, reviewStatus: "PENDING", reviewRevision: 1,
        });
      }
    });

    it("rejects wrong-owner media edits and hides unapproved galleries from other users", async () => {
      const listing = await repositories.listingAuthoring.create(
        seller.id,
        validated(),
        new Date(),
      );
      expect((await correct(other, listing.id, 0)).status).toBe(403);
      const galleryRequest = () =>
        new Request(
          `http://localhost/api/cloudinary-images?folder=listing-${listing.id}`,
        );
      expect(
        (await asUser(other, () => gallery(galleryRequest()))).status,
      ).toBe(404);
      expect(
        (await asUser(seller, () => gallery(galleryRequest()))).status,
      ).toBe(200);
      expect((await decide(listing.id)).status).toBe(200);
      expect((await asUser(null, () => gallery(galleryRequest()))).status).toBe(
        200,
      );
    });

    it("saves one of two Corrections that compete for the same revision", async () => {
      const listing = await repositories.listingAuthoring.create(
        seller.id,
        validated(),
        new Date(),
      );
      const responses = await Promise.all(
        [1100, 1200].map((miles) => correct(seller, listing.id, 0, { miles })),
      );
      expect(responses.map((item) => item.status).sort()).toEqual([200, 409]);
      const record = (await repositories.listingAuthoring.find(listing.id))!;
      expect([1100, 1200]).toContain(record.miles);
      expect(record.reviewRevision).toBe(1);
    });

    it("applies a Correction retried concurrently with one key once, and answers every retry with its result", async () => {
      const listing = await repositories.listingAuthoring.create(seller.id, validated(), new Date());
      const key = crypto.randomUUID();
      const responses = await Promise.all([0, 1].map(() => correct(seller, listing.id, 0, { miles: 1200 }, undefined, key)));
      expect(responses.map((item) => item.status)).toEqual([200, 200]);
      for (const response of responses)
        await expect(response.json()).resolves.toEqual({ saved: true, reviewStatus: "PENDING", reviewRevision: 1 });
      expect(
        await connection.database.collection("Listing").findOne({ _id: new ObjectId(listing.id) }, { promoteLongs: false }),
      ).toMatchObject({ miles: Long.fromNumber(1200), reviewRevision: Long.fromNumber(1), lastCorrectionKey: key, lastCorrectionRevision: Long.fromNumber(1) });

      // Once Review moves on, the retry still settles with the current Review state; other content under the key, or a new key, does not apply.
      expect((await decide(listing.id, 1)).status).toBe(200);
      const replay = await correct(seller, listing.id, 0, { miles: 1200 }, undefined, key);
      await expect(replay.json()).resolves.toEqual({ saved: true, reviewStatus: "APPROVED", reviewRevision: 2 });
      const reused = await correct(seller, listing.id, 0, { miles: 1300 }, undefined, key);
      expect(reused.status).toBe(409);
      await expect(reused.json()).resolves.toEqual({ error: "These changes don’t match the save you’re retrying. Reload this listing and try again." });
      expect((await correct(seller, listing.id, 0, { miles: 1300 })).status).toBe(409);
      expect(await repositories.listingAuthoring.find(listing.id)).toMatchObject({ miles: 1200, reviewStatus: "APPROVED", reviewRevision: 2 });
    });

    it("sets featured priority only on public listings without changing the review or auction", async () => {
      const { id } = await repositories.listingAuthoring.create(seller.id, validated(), new Date());
      const now = new Date();
      const authoring = repositories.listingAuthoring;
      expect(await authoring.setFeatured(id, true, now)).toBe(false);
      expect((await decide(id)).status).toBe(200);
      expect(await authoring.setFeatured(id, true, now)).toBe(true);
      expect(await authoring.setFeatured(id, true, now)).toBe(true);
      const listings = connection.database.collection("Listing");
      expect(await listings.findOne({ _id: new ObjectId(id) })).toMatchObject({
        isFeatured: true, reviewStatus: "APPROVED", status: "UPCOMING",
      });
      expect((await openAuction(id)).status).toBe(201);
      expect(await authoring.setFeatured(id, false, new Date())).toBe(true);
      expect(await listings.findOne({ _id: new ObjectId(id) })).toMatchObject({
        isFeatured: false, reviewStatus: "APPROVED", status: "LIVE",
      });
    });

    it("bounds and filters the review queue, limits history, and projects seller contact safely", async () => {
      const ids: string[] = [];
      const base = Date.now() - 100000;
      for (let index = 0; index < 22; index++)
        ids.push(
          (
            await repositories.listingAuthoring.create(
              seller.id,
              validated(),
              new Date(base + index),
            )
          ).id,
        );
      const cover = "https://res.cloudinary.com/demo/image/upload/cover.jpg";
      await connection.database
        .collection("Listing")
        .updateOne(
          { _id: new ObjectId(ids[0]) },
          {
            $unset: { status: "", reviewStatus: "" },
            $set: { coverImage: cover, images: [image, cover] },
          },
        );
      await connection.database
        .collection("Listing")
        .updateOne(
          { _id: new ObjectId(ids[1]) },
          { $set: { status: null, reviewStatus: null } },
        );
      const live = await repositories.listingAuthoring.create(
        seller.id,
        validated(),
        new Date(base - 1),
      );
      await connection.database.collection("Listing").updateOne(
        { _id: new ObjectId(live.id) },
        { $set: { status: "LIVE" } },
      );
      const first = await reviewQueue();
      expect(first.listings.map((item) => item.id)).toEqual(ids.slice(0, 20));
      expect(first.hasMore).toBe(true);
      expect(first.listings[0].user).toEqual({ name: "Seller" });
      expect(first.listings[0]).toMatchObject({ coverImage: cover, images: [image] });
      expect(
        (await reviewQueue(2)).listings.map((item) => item.id),
      ).toEqual(ids.slice(20));
      await connection.database
        .collection("Listing")
        .updateOne(
          { _id: new ObjectId(ids[0]) },
          { $set: { futureSecret: "private" } },
        );
      for (let index = 0; index < 55; index++)
        await repositories.listingAuthoring.addReview(
          ids[0],
          { revision: index, decision: "APPROVED", reason: "" },
          { id: admin.id, name: admin.name },
          new Date(base + index),
        );
      const detail = await reviewDetail(ids[0]);
      expect(detail.user).toEqual({ name: "Seller", email: seller.email });
      expect(detail).not.toHaveProperty("futureSecret");
      expect(detail.reviews).toHaveLength(50);
      expect(detail.reviews[0].revision).toBe(55);
      expect(await asUser(other, () => getListingReview(ids[0]))).toEqual({
        ok: false,
        reason: "not-admin",
      });
    });

    it("accepts a guarded write exactly when the Listing capabilities allow it, for every stored shape", async () => {
      const now = Date.now();
      const hour = 3_600_000;
      // Absent fields are left out of the stored document; null is stored as null.
      const absent = Symbol("absent");
      const auctions = {
        "missing status": { status: absent },
        "null status": { status: null },
        Upcoming: { status: "UPCOMING" },
        Open: { status: "LIVE", auctionStartsAt: new Date(now - hour), auctionEndsAt: new Date(now + hour), startingBid: Long.fromNumber(1000), bidIncrement: Long.fromNumber(100) },
        Closing: { status: "LIVE", auctionStartsAt: new Date(now - 2 * hour), auctionEndsAt: new Date(now - hour) },
        Sold: { status: "ENDED", result: "SOLD", auctionStartsAt: new Date(now - 2 * hour), auctionEndsAt: new Date(now - hour), currentBid: Long.fromNumber(1000), highestBidderId: new ObjectId(other.id) },
        Unsold: { status: "ENDED", result: "RESERVE_NOT_MET", auctionStartsAt: new Date(now - 2 * hour), auctionEndsAt: new Date(now - hour) },
      };
      const reviews = { missing: absent, null: null, ...Object.fromEntries(reviewStatuses.map((status) => [status, status])) };
      const revisions = { missing: absent, null: null, "0": Long.ZERO, "4": Long.fromNumber(4) };

      const listings = connection.database.collection("Listing");
      const shapes: { name: string; id: ObjectId }[] = [];
      for (const [auction, fields] of Object.entries(auctions))
        for (const [review, reviewStatus] of Object.entries(reviews))
          for (const [revision, reviewRevision] of Object.entries(revisions)) {
            const { id } = await repositories.listingAuthoring.create(seller.id, validated(), new Date(now));
            const stored = { ...fields, reviewStatus, reviewRevision };
            const set = Object.fromEntries(Object.entries(stored).filter(([, value]) => value !== absent));
            const unset = Object.fromEntries(Object.entries(stored).filter(([, value]) => value === absent).map(([key]) => [key, ""]));
            await listings.updateOne({ _id: new ObjectId(id) }, { $set: set, ...(Object.keys(unset).length && { $unset: unset }) });
            shapes.push({ name: `${auction}, Review ${review}, revision ${revision}`, id: new ObjectId(id) });
          }
      expect(shapes).toHaveLength(7 * (reviewStatuses.length + 2) * 4);

      const matches = async (id: ObjectId, predicate: object) =>
        (await listings.countDocuments({ _id: id, ...predicate })) === 1;
      const disagreements: string[] = [];
      let allowed = 0;
      for (const { name, id } of shapes) {
        const listing = (await repositories.listingAuthoring.find(id.toHexString()))!;
        const asSeller = listingCapabilities(listing, { id: seller.id }, now);
        const asAdmin = listingCapabilities(listing, { id: admin.id, role: "ADMIN" }, now);
        const checks = {
          correct: [asSeller.correct.allowed, listingPredicates.correctable(listing)],
          review: [asAdmin.review.allowed, listingPredicates.reviewable(listing)],
          start: [asSeller.start.allowed, listingPredicates.startable(listing)],
          public: [isPublicListing(listing), listingPredicates.public()],
        } as const;
        for (const [capability, [allows, predicate]] of Object.entries(checks)) {
          if (allows) allowed++;
          if (allows !== (await matches(id, predicate)))
            disagreements.push(`${capability}: ${name} (capability ${allows ? "allows" : "refuses"})`);
        }
        // Another seller's Correction or start never matches.
        const foreign = { ...listing, userId: other.id };
        if ((await matches(id, listingPredicates.correctable(foreign))) ||
          (await matches(id, listingPredicates.startable(foreign))))
          disagreements.push(`foreign seller: ${name}`);
      }
      expect(disagreements).toEqual([]);
      // Sanity: the table exercises both answers.
      expect(allowed).toBeGreaterThan(0);
      expect(allowed).toBeLessThan(shapes.length * 4);
    });
  },
);
