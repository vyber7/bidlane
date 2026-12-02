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
import { ObjectId } from "mongodb";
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
import { POST as requestVerification } from "@/app/api/account/verify-email/route";
import { POST as confirm } from "@/app/api/verify-email/route";
import { verificationHash } from "@/server/auth/email-verification";
import * as provider from "@/server/platform/native-repositories";
import { TransactionRetryLimitError } from "./transaction-errors";
import { EmailProviderError } from "@/server/email/email";
import { installFakeEmail, type FakeEmail } from "@/server/email/testing";

const url = process.env.NATIVE_TEST_DATABASE_URL;
describe.skipIf(!url)(
  "native email verification on a local replica set",
  () => {
    let connection: DatabaseV8,
      repositories: NativeRepositories,
      user: AuthUser;
    let email: FakeEmail;
    beforeAll(async () => {
      const parsed = new ConnectionString(url!);
      if (
        parsed.hosts.length !== 1 ||
        !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) ||
        !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)
      )
        throw new Error(
          "Verification tests require a loopback bidlane_test_native_ database",
        );
      parsed.pathname += "_verification";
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
      for (const item of await connection.database.listCollections().toArray())
        await connection.database.collection(item.name).deleteMany({});
      vi.stubEnv("NEXTAUTH_URL", "https://bidlane.net");
      email = installFakeEmail({ from: "BidLane <alerts@bidlane.net>" });
      user = await repositories.users.create({
        email: "proof@example.com",
        name: "Proof",
        emailVerified: null,
      });
    });
    afterEach(() => {
      email.uninstall();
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
    const records = () => connection.database.collection("EmailVerification");
    const request = () =>
      sessions.run({ user: { email: user.email! } }, () =>
        requestVerification(
          new Request("http://localhost/api/account/verify-email", {
            method: "POST",
          }),
        ),
      );
    const redeem = (token: string) =>
      confirm(
        new Request("http://localhost/api/verify-email", {
          method: "POST",
          body: JSON.stringify({ token }),
        }),
      );
    const tokenFromMail = (index = 0): string => {
      const body = email.sent[index].message;
      return new URLSearchParams(
        new URL(body.text.match(/https:\/\/\S+/)![0]).hash.slice(1),
      ).get("token")!;
    };
    const saved = () => records().findOne({ _id: new ObjectId(user.id) });
    const account = () =>
      connection.database
        .collection("User")
        .findOne({ _id: new ObjectId(user.id) });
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

    it("commits an ObjectId-keyed hash and expiry before emailing only the authenticated address", async () => {
      email.onSend(async () => {
        expect(await saved()).not.toBeNull();
      });
      expect((await request()).status).toBe(200);
      const token = tokenFromMail(),
        record = (await saved())!;
      expect(token).toMatch(/^[a-f0-9]{64}$/);
      expect(record.tokenHash).toBe(verificationHash(token));
      expect(record._id).toEqual(new ObjectId(user.id));
      expect(record.email).toBe(user.email);
      expect(record.expiresAt.getTime() - record.requestedAt.getTime()).toBe(
        30 * 60_000,
      );
      expect(JSON.stringify(record)).not.toContain(token);
      const body = email.sent[0].message,
        link = new URL(body.text.match(/https:\/\/\S+/)![0]);
      expect(body.to).toEqual([user.email]);
      expect(link.origin + link.pathname).toBe(
        "https://bidlane.net/verify-email",
      );
      expect(link.search).toBe("");
      expect(
        await connection.database
          .collection("EmailVerification")
          .findOne({ _id: new ObjectId(user.id) }, { promoteLongs: false }),
      ).toMatchObject({
        _id: new ObjectId(user.id),
        email: user.email,
        tokenHash: verificationHash(token),
      });
      await expect(
        records().insertOne({ ...record, _id: new ObjectId() }),
      ).rejects.toMatchObject({ code: 11000 });
    });

    it("sends once and returns cooldown for concurrent first requests", async () => {
      const responses = await Promise.all([request(), request()]);
      expect(responses.map((item) => item.status).sort()).toEqual([200, 429]);
      expect(email.attempted).toHaveLength(1);
      expect(await records().countDocuments()).toBe(1);
    });

    it("rotates an older token exactly once during concurrent resends", async () => {
      await request();
      const oldToken = tokenFromMail();
      await records().updateOne(
        { _id: new ObjectId(user.id) },
        { $set: { requestedAt: new Date(Date.now() - 61_000) } },
      );
      const responses = await Promise.all([request(), request()]);
      expect(responses.map((item) => item.status).sort()).toEqual([200, 429]);
      expect(email.attempted).toHaveLength(2);
      expect((await redeem(oldToken)).status).toBe(400);
      expect((await redeem(tokenFromMail(1))).status).toBe(200);
    });

    it("consumes a token and updates emailVerified/updatedAt atomically, with one winner for a replay race", async () => {
      await request();
      const token = tokenFromMail(),
        before = (await account())!;
      const responses = await Promise.all([redeem(token), redeem(token)]);
      expect(responses.map((item) => item.status).sort()).toEqual([200, 400]);
      expect(await saved()).toBeNull();
      const verified = (await account())!;
      expect(verified.emailVerified).toBeInstanceOf(Date);
      expect(verified.updatedAt).toEqual(verified.emailVerified);
      expect(verified.updatedAt.getTime()).toBeGreaterThanOrEqual(
        before.updatedAt.getTime(),
      );
      expect(
        (
          await connection.database
            .collection("User")
            .findOne({ _id: new ObjectId(user.id) }, { promoteLongs: false })
        )?.emailVerified,
      ).toEqual(verified.emailVerified);
      expect((await redeem(token)).status).toBe(400);
    });

    it.each(["changed", "deleted"])(
      "rejects proof for a %s account and rolls back token consumption",
      async (kind) => {
        await request();
        const token = tokenFromMail(),
          before = await saved();
        if (kind === "changed")
          await connection.database
            .collection("User")
            .updateOne(
              { _id: new ObjectId(user.id) },
              { $set: { email: "changed@example.com" } },
            );
        else
          await connection.database
            .collection("User")
            .deleteOne({ _id: new ObjectId(user.id) });
        expect((await redeem(token)).status).toBe(400);
        expect(await saved()).toEqual(before);
        if (kind === "changed")
          expect((await account())?.emailVerified).toBeNull();
      },
    );

    it("rolls back token consumption on a failed account write, then permits retry", async () => {
      await request();
      const token = tokenFromMail(),
        before = await saved();
      await rejectWrites("User", async () => {
        expect((await redeem(token)).status).toBe(500);
      });
      expect(await saved()).toEqual(before);
      expect((await account())?.emailVerified).toBeNull();
      expect((await redeem(token)).status).toBe(200);
    });

    it("never contacts the provider if storing the request fails", async () => {
      await rejectWrites("EmailVerification", async () => {
        expect((await request()).status).toBe(500);
      });
      expect(await saved()).toBeNull();
      expect(email.attempted).toHaveLength(0);
    });

    it("retains cooldown after provider rejection without exposing provider details", async () => {
      email.failNext(new EmailProviderError("http_403", true, 0, true));
      const response = await request();
      expect(response.status).toBe(502);
      expect(await response.text()).not.toContain("private provider");
      expect(await saved()).not.toBeNull();
      expect((await request()).status).toBe(429);
      expect(email.attempted).toHaveLength(1);
    });

    it("emails once after a transaction retry using the hash that actually committed", async () => {
      await repositories.emailVerifications.replace({
        id: user.id,
        email: user.email!,
        tokenHash: verificationHash("a".repeat(64)),
        requestedAt: new Date(Date.now() - 61_000),
        expiresAt: new Date(Date.now() + 60_000),
      });
      const original = provider.withNativeTransaction;
      let changed = false;
      vi.spyOn(provider, "withNativeTransaction").mockImplementation(
        (operation, options) =>
          original(async (tx) => {
            const find = tx.emailVerifications.find;
            tx.emailVerifications.find = async (id) => {
              const result = await find(id);
              if (!changed) {
                changed = true;
                await records().updateOne(
                  { _id: new ObjectId(user.id) },
                  { $set: { tokenHash: verificationHash("b".repeat(64)) } },
                );
              }
              return result;
            };
            return operation(tx);
          }, options),
      );
      expect((await request()).status).toBe(200);
      expect(email.attempted).toHaveLength(1);
      expect((await saved())?.tokenHash).toBe(
        verificationHash(tokenFromMail()),
      );
    });

    it("rejects expired proof without consuming it", async () => {
      await request();
      const token = tokenFromMail();
      await records().updateOne(
        { _id: new ObjectId(user.id) },
        { $set: { expiresAt: new Date(Date.now() - 1) } },
      );
      expect((await redeem(token)).status).toBe(400);
      expect(await saved()).not.toBeNull();
      expect((await account())?.emailVerified).toBeNull();
    });

    it("returns the verified state without sending or storing another token", async () => {
      await connection.database
        .collection("User")
        .updateOne(
          { _id: new ObjectId(user.id) },
          { $set: { emailVerified: new Date() } },
        );
      expect(await (await request()).json()).toEqual({ verified: true });
      expect(await saved()).toBeNull();
      expect(email.attempted).toHaveLength(0);
    });

    it("keeps bounded transaction failures retryable without sending an email", async () => {
      vi.spyOn(provider, "withNativeTransaction").mockRejectedValue(
        new TransactionRetryLimitError(),
      );
      expect((await request()).status).toBe(503);
      expect((await redeem("a".repeat(64))).status).toBe(503);
      expect(email.attempted).toHaveLength(0);
      expect(await saved()).toBeNull();
    });
  },
);
