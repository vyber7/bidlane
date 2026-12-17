import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { MongoClient, ObjectId, type Db } from "mongodb";
import ConnectionString from "mongodb-connection-string-url";
import { failureDecision, problemReportRepository } from "./problem-reports";

const url = process.env.NATIVE_TEST_DATABASE_URL;
describe.skipIf(!url)("private problem reports on local MongoDB", () => {
  let client: MongoClient, db: Db, reports: ReturnType<typeof problemReportRepository>;
  const [buyer, seller, admin, other] = Array.from({ length: 4 }, () => new ObjectId().toHexString());
  const input = { category: "pickup", description: "No one arrived.", number: 1 } as const;
  const now = new Date();
  const inserted: ObjectId[] = [];

  beforeAll(async () => {
    const parsed = new ConnectionString(url!);
    if (parsed.hosts.length !== 1 || !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) || !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)) {
      throw new Error("Report tests require a loopback bidlane_test_native_ database");
    }
    parsed.pathname += "_reports";
    client = new MongoClient(parsed.toString(), { directConnection: true, serverSelectionTimeoutMS: 5000 });
    await client.connect();
    db = client.db();
    reports = problemReportRepository(db);
  });
  afterEach(async () => {
    if (!db) return;
    await db.collection("ProblemReport").deleteMany({ listingId: { $in: inserted } });
    await db.collection("Listing").deleteMany({ _id: { $in: inserted.splice(0) } });
  });
  afterAll(async () => { await client?.close(); });

  async function sale(overrides: Record<string, unknown> = {}) {
    const _id = new ObjectId();
    inserted.push(_id);
    await db.collection("Listing").insertOne({
      _id, userId: new ObjectId(seller), highestBidderId: new ObjectId(buyer),
      status: "ENDED", result: "SOLD", make: "Porsche", model: "Cayman", year: 2021, ...overrides,
    });
    return _id.toHexString();
  }

  it.each([{ result: "RESERVE_NOT_MET" }, { status: "LIVE" }, { highestBidderId: null }, { highestBidderId: new ObjectId(seller) }])(
    "denies reports without a Sold Auction and two participants %j", async fields => {
      expect(await reports.submit(await sale(fields), seller, input, now)).toBe("not-found");
    },
  );

  it("keeps the two participants' reports independent and excludes interested administrators", async () => {
    const id = await sale();
    expect(await reports.submit(id, other, input, now)).toBe("not-found");
    expect(await reports.submit(id, buyer, { ...input, category: "unpaid" }, now)).toBe("invalid-category");
    expect(await reports.submit(id, seller, { ...input, category: "condition" }, now)).toBe("invalid-category");
    await reports.submit(id, buyer, input, now);
    await reports.submit(id, seller, { ...input, category: "unpaid" }, now);
    expect(await reports.forReporter(buyer, [id])).toMatchObject([{ category: "pickup" }]);
    expect(await reports.forReporter(seller, [id])).toMatchObject([{ category: "unpaid" }]);
    expect(await reports.forReporter(other, [id])).toEqual([]);
    const queue = await reports.queue(admin, false, 0, 10);
    expect(queue).toHaveLength(2);
    for (const participant of [seller, buyer]) {
      expect(await reports.queue(participant, false, 0, 10)).toEqual([]);
      for (const row of queue) {
        expect(await reports.act(participant, { action: "review", revision: 0, id: row.id }, now)).toBeNull();
      }
    }
  });

  it("keeps Failure reasons out of reporter history and permits later reports from either participant", async () => {
    const id = await sale({ handoffFailedAt: now, handoffFailureCategory: "paymentReversal" });
    const reportId = `${id}:${buyer}:1`;
    const { history } = failureDecision({
      reportId, adminId: new ObjectId(admin), at: now, category: "paymentReversal", explanation: "Private evidence",
    });
    await db.collection<{ _id: string } & Record<string, unknown>>("ProblemReport").insertOne({
      _id: reportId, listingId: new ObjectId(id), reporterId: new ObjectId(buyer), counterpartyId: new ObjectId(seller),
      ...input, createdAt: now, status: "resolved", resolvedAt: now, resolution: "Case closed", history: [history],
    });
    expect(await reports.forReporter(buyer, [id])).toStrictEqual([{
      ...input, listingId: id, createdAt: now.toISOString(), status: "resolved",
      resolvedAt: now.toISOString(), resolution: "Case closed",
    }]);
    expect(await reports.forReporter(seller, [id])).toEqual([]);
    for (const participant of [buyer, seller]) {
      expect(await reports.queue(participant, true, 0, 10)).toEqual([]);
    }
    expect(await reports.submit(id, buyer, { ...input, number: 2 }, now)).toMatchObject({ status: "open" });
    expect(await reports.submit(id, seller, input, now)).toMatchObject({ status: "open" });
    expect(await reports.submit(id, buyer, { ...input, number: 3 }, now)).toBe("conflict");
    expect(await reports.submit(id, seller, { ...input, number: 2 }, now)).toBe("conflict");
    expect(await reports.forReporter(buyer, [id])).toHaveLength(2);
    expect(await reports.forReporter(seller, [id])).toHaveLength(1);
    expect(await reports.forReporter(other, [id])).toEqual([]);
  });

  it("deduplicates concurrent submissions and protects notes, resolution history and the shared checklist", async () => {
    const id = await sale({ paymentSellerConfirmedAt: now });
    const before = await db.collection("Listing").findOne({ _id: new ObjectId(id) });
    const [first, retry] = await Promise.all([1, 2].map(() => reports.submit(id, buyer, input, now)));
    expect(first).toMatchObject({ status: "open" });
    expect(retry).toEqual(first);
    expect(await reports.submit(id, buyer, { ...input, description: "Different." }, now)).toBe("conflict");
    expect(await reports.submit(id, buyer, { ...input, number: 2 }, now)).toBe("conflict");

    const [report] = await reports.queue(admin, false, 0, 10);
    const note = { id: report.id, revision: 0, action: "note", note: "Internal only" } as const;
    expect(await reports.act(admin, note, now)).toEqual({
      reporterId: buyer, listingId: id, number: 1, vehicle: "2021 Porsche Cayman",
    });
    expect(await reports.act(admin, note, now)).toBeNull();
    const resolve = { id: report.id, revision: 1, action: "resolve", resolution: "Pickup rearranged." } as const;
    const changes = await Promise.all([admin, other].map(actor => reports.act(actor, resolve, now)));
    expect(changes.filter(Boolean)).toHaveLength(1);
    expect(await reports.act(admin, { ...note, revision: 2 }, now)).toBeNull();
    expect(await reports.queue(admin, false, 0, 10)).toEqual([]);
    expect(await reports.queue(admin, true, 0, 10)).toMatchObject([{
      history: [{ action: "note", note: note.note }, { action: "resolve" }], resolution: resolve.resolution,
    }]);
    const [visible] = await reports.forReporter(buyer, [id]);
    expect(visible).toEqual({
      ...input, listingId: id, createdAt: now.toISOString(), resolvedAt: now.toISOString(),
      status: "resolved", resolution: resolve.resolution,
    });
    expect(await reports.submit(id, buyer, input, new Date())).toEqual(visible);
    expect(await reports.submit(id, buyer, { ...input, number: 2 }, now)).toMatchObject({ status: "open" });
    expect(await reports.forReporter(buyer, [id])).toMatchObject([{ number: 2 }, { number: 1 }]);
    expect(await db.collection("Listing").findOne({ _id: new ObjectId(id) })).toEqual(before);
  });
});
