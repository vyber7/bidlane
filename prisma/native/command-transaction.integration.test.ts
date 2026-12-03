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
import { ObjectId, type Document, type Filter } from "mongodb";
import ConnectionString from "mongodb-connection-string-url";
import bcrypt from "bcrypt";
import { createDatabaseV8, type DatabaseV8 } from "../v8/client";
import {
  createNativeRepositories,
  type NativeRepositories,
} from "./repositories";
import { ensureNativeIndexes } from "./indexes.mjs";

const state = vi.hoisted(() => ({
  connection: undefined as DatabaseV8 | undefined,
}));
vi.mock("@/server/platform/prismadb-v8", () => ({
  getDatabaseV8: () => {
    if (!state.connection)
      throw new Error("Local command database is not initialized");
    return state.connection;
  },
}));
vi.mock("@/server/platform/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { POST as forgotPassword } from "@/app/api/forgot-password/route";
import { POST as resetPasswordRoute } from "@/app/api/reset-password/route";
import { POST as confirmVerification } from "@/app/api/verify-email/route";
import { authOptions } from "@/server/auth/auth-config";
import { resetHash } from "@/server/auth/password-reset";
import { verificationHash } from "@/server/auth/email-verification";
import { installFakeEmail, type FakeEmail } from "@/server/email/testing";

const post = (path: string, body: unknown) =>
  new Request(`http://localhost${path}`, {
    method: "POST",
    body: JSON.stringify(body),
  });

// Commands run their transactions through the command transaction. These
// tests drive them against a real replica set: a refusal rolls back, and a
// conflicting open transaction is reported as the command's refusal within
// the shared attempt and time limits instead of hanging.
const url = process.env.NATIVE_TEST_DATABASE_URL;
describe.skipIf(!url)(
  "command transactions on a local MongoDB replica set",
  () => {
    let connection: DatabaseV8;
    let repositories: NativeRepositories;
    let email: FakeEmail;
    beforeAll(async () => {
      const parsed = new ConnectionString(url!);
      if (
        parsed.hosts.length !== 1 ||
        !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) ||
        !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)
      )
        throw new Error(
          "Command transaction tests require a loopback bidlane_test_native_ database",
        );
      parsed.pathname += "_commands";
      connection = createDatabaseV8(parsed.toString());
      state.connection = connection;
      await connection.mongoClient.connect();
      await connection.database.dropDatabase();
      await ensureNativeIndexes(connection.database);
      repositories = createNativeRepositories(connection.database);
    }, 30_000);
    beforeEach(async () => {
      for (const item of await connection.database.listCollections().toArray())
        await connection.database.collection(item.name).deleteMany({});
      vi.stubEnv("NEXTAUTH_SECRET", "local-command-test-secret");
      vi.stubEnv("NEXTAUTH_URL", "https://bidlane.net");
      email = installFakeEmail({ from: "BidLane <alerts@bidlane.net>" });
    });
    afterEach(() => {
      email.uninstall();
      vi.unstubAllEnvs();
    });
    afterAll(async () => {
      if (connection) {
        await connection.database.dropDatabase();
        await connection.close();
        state.connection = undefined;
      }
    }, 30_000);

    /** Holds a write on the document in another open transaction while `run` executes. */
    async function whileLocked<T>(
      collection: string,
      filter: Filter<Document>,
      write: Document,
      run: () => Promise<T>,
    ): Promise<T> {
      const session = connection.mongoClient.startSession();
      try {
        session.startTransaction();
        await connection.database
          .collection(collection)
          .updateOne(filter, write, { session, upsert: true });
        return await run();
      } finally {
        await session.abortTransaction().catch(() => {});
        await session.endSession();
      }
    }
    /** Fails the test if the command is unbounded under contention. */
    const bounded = <T>(work: Promise<T>) =>
      Promise.race([
        work,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("command did not give up")), 10_000),
        ),
      ]);

    async function issueReset(userId: string, address: string) {
      const token = "a".repeat(64),
        now = new Date();
      await repositories.passwordResets.replace({
        id: "reset",
        email: address,
        nonce: "n",
        tokenHash: resetHash(token),
        requestedAt: now,
        expiresAt: new Date(now.getTime() + 1_800_000),
        userId,
        sessionVersion: "",
        usedAt: null,
      });
      return token;
    }
    const savedReset = () =>
      connection.database.collection("PasswordReset").findOne({ _id: "reset" as never });

    it("answers a contended password-reset request as busy without queuing an email", async () => {
      const response = await whileLocked(
        "PasswordReset",
        { _id: resetHash("user@example.com") as never },
        { $set: { lockedBy: "competitor" } },
        () =>
          bounded(
            forgotPassword(post("/api/forgot-password", { email: "user@example.com" })),
          ),
      );
      expect(response.status).toBe(503);
      expect(await connection.database.collection("RecoveryEmail").countDocuments()).toBe(0);
    });

    it("answers a contended password reset as busy and leaves the link usable", async () => {
      const user = await repositories.users.create({
        email: "reset@example.com",
        hashedPassword: await bcrypt.hash("old password", 4),
      });
      const token = await issueReset(user.id, "reset@example.com");
      const response = await whileLocked(
        "PasswordReset",
        { _id: "reset" as never },
        { $set: { lockedBy: "competitor" } },
        () =>
          bounded(
            resetPasswordRoute(
              post("/api/reset-password", { token, password: "a new long password", confirmPassword: "a new long password" }),
            ),
          ),
      );
      expect(response.status).toBe(503);
      expect((await savedReset())?.usedAt).toBeNull();
      expect(
        (await resetPasswordRoute(
          post("/api/reset-password", { token, password: "a new long password", confirmPassword: "a new long password" }),
        )).status,
      ).toBe(200);
    });

    it("rolls back the claim when a password reset is refused inside the transaction", async () => {
      const user = await repositories.users.create({
        email: "reset@example.com",
        hashedPassword: await bcrypt.hash("old password", 4),
      });
      const token = await issueReset(user.id, "reset@example.com");
      // The account changed after the link was issued.
      await connection.database
        .collection("User")
        .updateOne({ _id: new ObjectId(user.id) }, { $set: { sessionVersion: "rotated" } });
      const response = await resetPasswordRoute(
        post("/api/reset-password", { token, password: "a new long password", confirmPassword: "a new long password" }),
      );
      expect(response.status).toBe(400);
      expect((await savedReset())?.usedAt).toBeNull();
      expect(await connection.database.collection("RecoveryEmail").countDocuments()).toBe(0);
    });

    it("answers a contended email verification as busy and leaves the link usable", async () => {
      const user = await repositories.users.create({ email: "proof@example.com", emailVerified: null });
      const token = "b".repeat(64),
        now = new Date();
      await repositories.emailVerifications.replace({
        id: user.id,
        email: user.email!,
        tokenHash: verificationHash(token),
        requestedAt: now,
        expiresAt: new Date(now.getTime() + 1_800_000),
      });
      const response = await whileLocked(
        "User",
        { _id: new ObjectId(user.id) },
        { $set: { name: "competitor" } },
        () => bounded(confirmVerification(post("/api/verify-email", { token }))),
      );
      expect(response.status).toBe(503);
      expect(
        await connection.database.collection("EmailVerification").countDocuments(),
      ).toBe(1);
      expect((await confirmVerification(post("/api/verify-email", { token }))).status).toBe(200);
    });

    it("gives up linking a contended OAuth account within the shared limits", async () => {
      const user = await repositories.users.create({ email: "oauth@example.com" });
      const account = {
        userId: user.id,
        provider: "github",
        providerAccountId: "subject",
        type: "oauth" as const,
      };
      await whileLocked(
        "Account",
        { provider: "github", providerAccountId: "subject" },
        { $set: { userId: new ObjectId(), type: "oauth" } },
        () =>
          expect(bounded(authOptions.adapter!.linkAccount!(account))).rejects.toThrow(
            /busy/i,
          ),
      );
      expect(await connection.database.collection("Account").countDocuments()).toBe(0);
      await authOptions.adapter!.linkAccount!(account);
      expect(await connection.database.collection("Account").countDocuments()).toBe(1);
    });
  },
);
