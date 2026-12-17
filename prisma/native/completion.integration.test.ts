import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { MongoClient, ObjectId, type Db } from "mongodb";
import ConnectionString from "mongodb-connection-string-url";
import { completionEmail, reminderContent } from "@/domain/notifications/completion-email";
import { notificationEmailRepository } from "./notification-emails";
import { completionRepository } from "./completion";
import { completionReminderDueAt, transactionCompletion } from "@/domain/listing/transaction-completion";

const url = process.env.NATIVE_TEST_DATABASE_URL;
describe.skipIf(!url)("shared completion persistence on local MongoDB", () => {
  let client: MongoClient, database: Db, repository: ReturnType<typeof completionRepository>;
  const seller = new ObjectId(), buyer = new ObjectId(), stranger = new ObjectId();
  const inserted: ObjectId[] = [];
  const now = new Date("2026-11-14T12:00:00Z");

  beforeAll(async () => {
    const parsed = new ConnectionString(url!);
    if (parsed.hosts.length !== 1 || !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) || !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)) {
      throw new Error("Completion tests require a loopback bidlane_test_native_ database");
    }
    parsed.pathname += "_completion";
    client = new MongoClient(parsed.toString(), { directConnection: true, serverSelectionTimeoutMS: 5_000 });
    await client.connect();
    database = client.db();
    repository = completionRepository(database);
  });
  afterEach(async () => {
    if (database && inserted.length) await database.collection("Listing").deleteMany({ _id: { $in: inserted.splice(0) } });
  });
  afterAll(async () => { await client?.close(); });
  async function listing(overrides: Record<string, unknown> = {}) {
    const _id = new ObjectId();
    inserted.push(_id);
    await database.collection("Listing").insertOne({ _id, year: 2020, make: "Porsche", model: "911", userId: seller, highestBidderId: buyer, status: "ENDED", result: "SOLD", updatedAt: now, ...overrides });
    return _id.toHexString();
  }

  it("starts historical sales empty and exposes the same state to only the buyer and seller", async () => {
    const id = await listing();
    expect(await repository.find(id, buyer.toHexString())).toEqual({ role: "buyer", failed: false, completion: transactionCompletion({}) });
    expect(await repository.find(id, seller.toHexString())).toEqual({ role: "seller", failed: false, completion: transactionCompletion({}) });
    expect(await repository.find(id, stranger.toHexString())).toBeNull();
    expect(await repository.confirm(id, stranger.toHexString(), "payment", true, now)).toBeNull();
    expect(await repository.find(new ObjectId().toHexString(), buyer.toHexString())).toBeNull();
  });

  it("preserves Failed handoff history for participants and rejects edits and stale reminders", async () => {
    const id = await listing({ paymentBuyerConfirmedAt: now, completionReminderDueAt: now });
    expect(await repository.reminderCandidates(now, 10)).toEqual([{ id }]);
    await database.collection("Listing").updateOne({ _id: new ObjectId(id) }, { $set: { handoffFailedAt: now } });
    expect(await repository.confirm(id, buyer.toHexString(), "payment", false, now)).toBe("failed");
    expect(await repository.confirm(id, seller.toHexString(), "pickup", true, now)).toBe("failed");
    expect(await repository.confirm(id, stranger.toHexString(), "pickup", true, now)).toBeNull();
    expect(await repository.find(id, stranger.toHexString())).toBeNull();
    for (const viewer of [buyer, seller]) {
      expect(await repository.find(id, viewer.toHexString())).toMatchObject({
        failed: true, completion: transactionCompletion({ paymentBuyerConfirmedAt: now }),
      });
    }
    expect(await repository.reminderCandidates(now, 10)).toEqual([]);
    expect(await repository.claimReminder(id, now)).toBeNull();
  });

  it("suppresses an already claimed reminder on first delivery and retry after failure", async () => {
    const id = await listing({ location: "Miami", description: "911", completionReminderDueAt: now });
    const claim = await repository.claimReminder(id, now);
    const reminder = reminderContent(claim!.sale, "buyer", claim!.completion, now)!;
    const emails = notificationEmailRepository(database);
    const attempt = { userId: buyer.toHexString(), eventKey: reminder.eventKey, read: false, retry: false };
    expect(completionEmail.isRelevant((await emails.listing(id))!, attempt)).toBe(true);
    await database.collection("Listing").updateOne({ _id: new ObjectId(id) }, { $set: { handoffFailedAt: now } });
    const failed = (await emails.listing(id))!;
    expect(completionEmail.isRelevant(failed, attempt)).toBe(false);
    expect(completionEmail.isRelevant(failed, { ...attempt, retry: true })).toBe(false);
  });

  it.each([
    { status: "LIVE" }, { status: "UPCOMING" }, { result: "RESERVE_NOT_MET" },
    { highestBidderId: null }, { highestBidderId: seller },
  ])("rejects an ineligible auction: %j", async (overrides) => {
    const id = await listing({ ...overrides, completionReminderDueAt: now });
    expect(await repository.claimReminder(id, now)).toBeNull();
    expect(await repository.find(id, seller.toHexString())).toBeNull();
    expect(await repository.confirm(id, seller.toHexString(), "payment", true, now)).toBeNull();
  });

  it("resets the stall timer only on a change and refuses stale claims", async () => {
    const id = await listing();
    const due = completionReminderDueAt(now);
    const later = new Date(now.getTime() + 60000);
    expect(await repository.reminderCandidates(due, 10)).toEqual([]);
    await repository.confirm(id, buyer.toHexString(), "payment", true, now);
    await repository.confirm(id, buyer.toHexString(), "payment", true, later);
    expect(await repository.reminderCandidates(due, 10)).toEqual([{ id }]);
    await repository.confirm(id, seller.toHexString(), "pickup", true, later);
    expect(await repository.claimReminder(id, due)).toBeNull();
    const nextDue = completionReminderDueAt(later);
    expect(await repository.claimReminder(id, nextDue)).toMatchObject({ dueAt: nextDue });
    await repository.confirm(id, seller.toHexString(), "pickup", true, nextDue);
    expect(await repository.reminderCandidates(completionReminderDueAt(nextDue), 10)).toEqual([]);
  });

  it("preserves simultaneous confirmations, retries, and the other party's confirmation when reopened", async () => {
    const id = await listing();
    await Promise.all((["payment", "paperwork", "pickup"] as const).flatMap((step) =>
      [buyer, seller].map((user) => repository.confirm(id, user.toHexString(), step, true, now)),
    ));
    const complete = transactionCompletion({
      paymentBuyerConfirmedAt: now, paymentSellerConfirmedAt: now,
      paperworkBuyerConfirmedAt: now, paperworkSellerConfirmedAt: now,
      pickupBuyerConfirmedAt: now, pickupSellerConfirmedAt: now,
    });
    expect((await repository.find(id, buyer.toHexString()))?.completion).toEqual(complete);
    await repository.confirm(id, buyer.toHexString(), "payment", true, new Date(now.getTime() + 60_000));
    expect((await repository.find(id, seller.toHexString()))?.completion).toEqual(complete);
    expect(await repository.reminderCandidates(completionReminderDueAt(now), 10)).toEqual([]);
    await repository.confirm(id, buyer.toHexString(), "pickup", false, now);
    expect(await repository.reminderCandidates(completionReminderDueAt(now), 10)).toEqual([{ id }]);
    complete.pickup.buyer = null;
    expect((await repository.find(id, seller.toHexString()))?.completion).toEqual(complete);
    expect((await database.collection("Listing").findOne({ _id: new ObjectId(id) }))?.updatedAt).toEqual(now);
  });
});
