import { agreements } from "../../domain/account/marketplace-registration";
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
import ConnectionString from "mongodb-connection-string-url";
import { createDatabaseV8, type DatabaseV8 } from "../v8/client";
import {
  createNativeRepositories,
  type NativeRepositories,
} from "./repositories";
import { ensureNativeIndexes } from "./indexes.mjs";
import type { Registration } from "./marketplace-registration";
import type { AuthUser } from "./auth";

const state = vi.hoisted(() => ({
  connection: undefined as DatabaseV8 | undefined,
}));
const sessions = new AsyncLocalStorage<{ user: { email: string } } | null>();
vi.mock("@/server/platform/prismadb-v8", () => ({
  getDatabaseV8: () => {
    if (!state.connection)
      throw new Error("Local verification database is not initialized");
    return state.connection;
  },
}));
vi.mock("@/server/queries/getSession", () => ({
  getSession: async () => sessions.getStore() ?? null,
}));
vi.mock("@/server/platform/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));
import { POST as register } from "@/app/api/account/marketplace-registration/route";

const url = process.env.NATIVE_TEST_DATABASE_URL;
describe.skipIf(!url)("marketplace registration through authenticated requests", () => {
  let connection: DatabaseV8, repositories: NativeRepositories, buyer: AuthUser;
  beforeAll(async () => {
    const parsed = new ConnectionString(url!);
    if (parsed.hosts.length !== 1 || !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) ||
      !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)) throw new Error("Expected local test database");
    parsed.pathname += "_bidders";
    connection = state.connection = createDatabaseV8(parsed.toString());
    await connection.mongoClient.connect();
    await connection.database.dropDatabase();
    await ensureNativeIndexes(connection.database);
    repositories = createNativeRepositories(connection.database);
  });
  beforeEach(async () => {
    for (const item of await connection.database.listCollections().toArray())
      await connection.database.collection(item.name).deleteMany({});
    vi.stubEnv("NEXTAUTH_SECRET", "test-secret");
    buyer = await repositories.users.create({ email: "buyer@example.test", name: "Buyer", emailVerified: new Date() });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    if (connection) {
      await connection.database.dropDatabase();
      await connection.close();
    }
  });

  const post = (body: unknown, user: AuthUser | null = buyer) =>
    sessions.run(user ? { user: { email: user.email! } } : null, () => register(new Request("http://localhost/api/account/marketplace-registration", {
      method: "POST", body: JSON.stringify(body),
    })));
  const details = { action: "details", legalName: "  Taylor Buyer ", phone: "+1 (202) 555-0123", revision: null };
  it("allows only the private name before email verification and preserves it across retries", async () => {
    const provider = fakeSms();
    const user = await repositories.users.create({ email: "new@example.test", name: "Display" });
    const name = { action: "name", legalName: "  Alex Morgan  ", revision: null };
    expect((await post(name, null)).status).toBe(401);
    expect((await post({ ...name, legalName: "  " }, user)).status).toBe(400);
    expect((await post({ ...name, phone: details.phone }, user)).status).toBe(400);
    const saved = await (await post(name, user)).json();
    expect(saved).toMatchObject({ legalName: "Alex Morgan", destination: "", verified: false, revision: expect.any(String) });
    expect(await (await post(name, user)).json()).toEqual(saved);
    expect((await post({ ...name, legalName: "Stale" }, user)).status).toBe(409);
    for (const body of [
      { ...details, revision: saved.revision },
      { action: "send", revision: saved.revision },
      { action: "check", challenge: saved.revision, code: "123456" },
      { action: "accept-bidder", version: agreements.bidder.version },
      { action: "accept-seller", version: agreements.seller.version },
    ]) expect((await post(body, user)).status).toBe(403);
    expect(provider).not.toHaveBeenCalled();
    expect((await repositories.users.byEmail(user.email!))?.name).toBe("Display");
    expect(await repositories.marketplaceRegistrations.find(buyer.id)).toBeNull();
  });

  it("saves phone details only for the verified account and rejects stale agreements", async () => {
    expect((await post(details, null)).status).toBe(401);
    const other = await repositories.users.create({ email: "other@example.test", name: "Other" });
    expect((await post(details, other)).status).toBe(403);
    expect((await post({ ...details, phone: undefined })).status).toBe(400);
    expect((await post({ ...details, phone: "+123" })).status).toBe(400);
    expect((await post({ ...details, phone: "+442079460123" })).status).toBe(400);
    expect((await post({ ...details, legalName: "  " })).status).toBe(400);
    const saved = await (await post(details)).json();
    expect(saved).toMatchObject({ legalName: "Taylor Buyer", destination: "+12025550123", verified: false, accepted: { bidder: false } });
    expect(await (await post(details)).json()).toEqual(saved);
    expect((await post({ action: "accept-bidder", version: "obsolete" })).status).toBe(409);
    expect((await post({ action: "accept-bidder", version: agreements.bidder.version })).status).toBe(409);
  });

  function fakeSms() {
    vi.stubEnv("TWILIO_ACCOUNT_SID", "AC" + "a".repeat(32));
    vi.stubEnv("TWILIO_AUTH_TOKEN", "fake-token");
    vi.stubEnv("TWILIO_VERIFY_SERVICE_SID", "VA" + "b".repeat(32));
    const provider = vi.fn(async (_url: string, init: RequestInit) => {
      const form = new URLSearchParams(String(init.body));
      const code = form.get("Code");
      if (code === "000000") return new Response(null, { status: 404 });
      return Response.json({ sid: "VE" + "c".repeat(32), to: "+12025550123", status: code === "123456" ? "approved" : "pending" });
    });
    vi.stubGlobal("fetch", provider);
    return provider;
  }

  it("registers to sell first and can later register to bid without another text", async () => {
    const sms = fakeSms();
    const sell = { action: "accept-seller", version: agreements.seller.version };
    expect((await post(sell, null)).status).toBe(401);
    expect((await post(sell)).status).toBe(409);
    const saved = await (await post(details)).json();
    expect((await post(sell)).status).toBe(409);
    const sent = await (await post({ action: "send", revision: saved.revision })).json();
    const checked = await post({ action: "check", challenge: sent.challenge, code: "123456" });
    expect(await checked.json()).toMatchObject({ verified: true, accepted: { bidder: false, seller: false } });
    expect((await post({ ...sell, version: "outdated" })).status).toBe(409);
    expect((await post({ ...sell, sellerAcceptedAt: "2026-01-01" })).status).toBe(400);
    const before = Date.now();
    expect(await (await post(sell)).json()).toMatchObject({ accepted: { bidder: false, seller: true } });
    const seller = await repositories.marketplaceRegistrations.find(buyer.id);
    expect(seller).toMatchObject({ sellerAgreementVersion: sell.version, sellerAcceptedAt: expect.any(Date) });
    expect(seller!.sellerAcceptedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(seller!.bidderAcceptedAt).toBeUndefined();
    const other = await repositories.users.create({ email: "other@example.test", emailVerified: new Date() });
    expect((await post(sell, other)).status).toBe(409);
    const bid = { action: "accept-bidder", version: agreements.bidder.version };
    expect(await (await post(bid)).json()).toMatchObject({ accepted: { bidder: true, seller: true } });
    expect(await (await post(sell)).json()).toMatchObject({ accepted: { bidder: true, seller: true } });
    expect(await repositories.marketplaceRegistrations.find(buyer.id)).toMatchObject({
      sellerAcceptedAt: seller!.sellerAcceptedAt, bidderAcceptedAt: expect.any(Date), bidderAgreementVersion: bid.version,
    });
    expect(sms).toHaveBeenCalledTimes(2);
  });

  it("credits a registered bidder and renews only the agreement that changed", async () => {
    const sms = fakeSms();
    const revision = crypto.randomUUID();
    const original = new Date("2026-01-01");
    const registrations = connection.database.collection<Registration>("MarketplaceRegistration");
    await registrations.insertOne({
      _id: buyer.id, revision, legalName: "Taylor Buyer", phone: "+12025550123", phoneVerifiedAt: original,
      bidderAgreementVersion: agreements.bidder.version, bidderAcceptedAt: original,
      sellerAgreementVersion: "outdated", sellerAcceptedAt: original,
    });
    const resume = () => post({ ...details, revision }).then(response => response.json());
    expect(await resume()).toMatchObject({ accepted: { bidder: true, seller: false }, verified: true });
    const sell = { action: "accept-seller", version: agreements.seller.version };
    expect((await post({ ...sell, version: "outdated" })).status).toBe(409);
    expect(await (await post(sell)).json()).toMatchObject({ accepted: { bidder: true, seller: true } });
    const updated = await registrations.findOne({ _id: buyer.id });
    expect(updated!.bidderAcceptedAt).toEqual(original);
    expect(updated!.sellerAcceptedAt!.getTime()).toBeGreaterThan(+original);

    await registrations.updateOne({ _id: buyer.id }, { $set: { bidderAgreementVersion: "outdated" } });
    expect(await resume()).toMatchObject({ accepted: { bidder: false, seller: true }, verified: true });
    expect((await post({ action: "accept-bidder", version: "outdated" })).status).toBe(409);
    const bid = await post({ action: "accept-bidder", version: agreements.bidder.version });
    expect(await bid.json()).toMatchObject({ accepted: { bidder: true, seller: true } });
    const renewed = await registrations.findOne({ _id: buyer.id });
    expect(renewed!.sellerAcceptedAt).toEqual(updated!.sellerAcceptedAt);
    expect(renewed!.bidderAcceptedAt!.getTime()).toBeGreaterThan(+original);
    expect(sms).not.toHaveBeenCalled();
  });

  it("keeps an existing bidder's pending text when correcting just the private name", async () => {
    const sms = fakeSms();
    const revision = crypto.randomUUID();
    const challenge = crypto.randomUUID();
    await connection.database.collection<Registration>("MarketplaceRegistration").insertOne({
      _id: buyer.id, revision, legalName: "Taylor", phone: "+12025550123",
      sentAt: new Date(), challenge, providerId: "VE" + "c".repeat(32),
    });

    const edit = { action: "details", revision, legalName: "Taylor Seller" };
    const saved = await (await post(edit)).json();
    expect(saved).toMatchObject({ legalName: "Taylor Seller", destination: "••• 0123", challenge, verified: false });
    expect(await (await post(edit)).json()).toEqual(saved);
    expect((await post({ action: "send", revision: saved.revision })).status).toBe(429);
    expect(sms).not.toHaveBeenCalled();

    const checked = await post({ action: "check", challenge, code: "123456" });
    expect(await checked.json()).toMatchObject({ verified: true, accepted: { bidder: false }, challenge: null, destination: "••• 0123" });
    expect(sms).toHaveBeenCalledTimes(1);
  });

  it("keeps an existing bidder's agreement and needs one new check only for a different number", async () => {
    const sms = fakeSms();
    const revision = crypto.randomUUID();
    const challenge = crypto.randomUUID();
    const acceptedOn = new Date("2026-01-01");
    await connection.database.collection<Registration>("MarketplaceRegistration").insertOne({
      _id: buyer.id, revision, legalName: "Taylor Buyer", phone: "+12025550125",
      phoneVerifiedAt: acceptedOn, challenge, bidderAgreementVersion: agreements.bidder.version, bidderAcceptedAt: acceptedOn,
      sellerAgreementVersion: agreements.seller.version, sellerAcceptedAt: acceptedOn,
    });

    const same = await post({ ...details, revision, phone: "+1 (202) 555-0125", legalName: "Taylor Seller" });
    const progress = await same.json();
    expect(progress).toMatchObject({ destination: "••• 0125", verified: true, accepted: { bidder: true } });
    const changed = await (await post({ ...details, revision: progress.revision })).json();
    expect(changed).toMatchObject({ destination: "+12025550123", verified: false, accepted: { bidder: true, seller: true }, challenge: null });
    expect((await post({ action: "check", challenge, code: "123456" })).status).toBe(409);
    expect(sms).not.toHaveBeenCalled();

    const sent = await (await post({ action: "send", revision: changed.revision })).json();
    const checked = await post({ action: "check", challenge: sent.challenge, code: "123456" });
    expect(await checked.json()).toMatchObject({ verified: true, accepted: { bidder: true, seller: true } });
    expect(await repositories.marketplaceRegistrations.find(buyer.id)).toMatchObject({ bidderAcceptedAt: acceptedOn, sellerAcceptedAt: acceptedOn });
  });

  it("sends once across concurrent requests, checks the current code and records explicit agreement", async () => {
    const sms = fakeSms();
    const saved = await (await post(details)).json();
    const send = { action: "send", revision: saved.revision };
    const responses = await Promise.all([post(send), post(send)]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 429]);
    expect(sms).toHaveBeenCalledTimes(1);
    const sent = await responses.find(r => r.ok)!.json();
    expect(sent.challenge).toBeTruthy();
    expect(sent.destination).toBe("••• 0123");
    const check = { action: "check", challenge: sent.challenge, code: "123456" };
    expect((await post({ ...check, code: "111111" })).status).toBe(400);
    const other = await repositories.users.create({ email: "other@example.test", emailVerified: new Date() });
    expect((await post(check, other)).status).toBe(409);
    expect(await (await post(check)).json()).toMatchObject({ verified: true, accepted: { bidder: false } });
    expect(await (await post(check)).json()).toMatchObject({ verified: true });
    expect((await post({ action: "accept-bidder", version: "old" })).status).toBe(409);
    const accept = { action: "accept-bidder", version: agreements.bidder.version };
    expect(await (await post(accept)).json()).toMatchObject({ verified: true, accepted: { bidder: true } });
    expect(await (await post(accept)).json()).toMatchObject({ accepted: { bidder: true } });
  });

  it("ignores approval arriving after a change of number and refuses an older details form", async () => {
    const sms = fakeSms();
    const saved = await (await post(details)).json();
    const sent = await (await post({ action: "send", revision: saved.revision })).json();
    const change = { ...details, phone: "+12025550125", revision: sent.revision };
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<Response>();
    sms.mockImplementationOnce(() => { started.resolve(); return response.promise; });
    const check = post({ action: "check", challenge: sent.challenge, code: "123456" });
    await started.promise;
    const updated = await (await post(change)).json();
    expect(updated).toMatchObject({ verified: false, challenge: null, destination: "+12025550125" });
    response.resolve(Response.json({ sid: "VE" + "c".repeat(32), to: "+12025550123", status: "approved" }));
    expect((await check).status).toBe(409);
    expect((await post(details)).status).toBe(409);
    expect((await post({ action: "accept-bidder", version: agreements.bidder.version })).status).toBe(409);
  });

  it("recovers after an SMS outage and refuses expired or mismatched provider checks", async () => {
    const sms = fakeSms();
    const saved = await (await post(details)).json();
    const send = { action: "send", revision: saved.revision };
    sms.mockRejectedValueOnce(new Error("private failure +12025550123"));
    const outage = await post(send);
    expect(outage.status).toBe(503);
    expect(await outage.text()).not.toContain("+12025550123");
    expect((await post(send)).status).toBe(429);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 61_000);
      const refreshed = await (await post(details)).json();
      const { challenge } = await (await post({ ...send, revision: refreshed.revision })).json();
      const check = { action: "check", challenge, code: "000000" };
      expect((await post(check)).status).toBe(410);
      sms.mockResolvedValueOnce(Response.json({ status: "approved", sid: "VE" + "c".repeat(32), to: "+12025550129" }));
      expect((await post({ ...check, code: "123456" })).status).toBe(503);
      expect((await post({ action: "accept-bidder", version: agreements.bidder.version })).status).toBe(409);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds SMS costs across accounts sharing the same normalized destination", async () => {
    const sms = fakeSms();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-01T10:15:00Z"));
      for (let index = 0; index < 6; index++) {
        const user = await repositories.users.create({ email: `buyer${index}@example.test`, emailVerified: new Date() });
        const saved = await (await post({ ...details, phone: index % 2 ? "+12025550123" : details.phone }, user)).json();
        const response = await post({ action: "send", revision: saved.revision }, user);
        expect(response.status).toBe(index < 5 ? 200 : 429);
        if (index === 5) expect(response.headers.get("Retry-After")).toBe("2700");
      }
      expect(sms).toHaveBeenCalledTimes(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects delayed send replays and keeps the previous code usable when a resend fails", async () => {
    const sms = fakeSms();
    const saved = await (await post(details)).json();
    const send = { action: "send", revision: saved.revision };
    const sent = await (await post(send)).json();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 61_000);
      expect((await post(send)).status).toBe(409);
      expect(sms).toHaveBeenCalledTimes(1);
      sms.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "123" } }));
      const blocked = await post({ ...send, revision: sent.revision });
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("Retry-After")).toBe("123");
      const checked = await post({ action: "check", challenge: sent.challenge, code: "123456" });
      expect(await checked.json()).toMatchObject({ verified: true });
    } finally {
      vi.useRealTimers();
    }
  });
});
