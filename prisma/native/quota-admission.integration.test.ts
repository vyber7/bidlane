import { createHash, createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ConnectionString from "mongodb-connection-string-url";
import { createDatabaseV8, type DatabaseV8 } from "../v8/client";

const state = vi.hoisted(() => ({ connection: undefined as DatabaseV8 | undefined }));
vi.mock("@/server/platform/prismadb-v8", () => ({
  getDatabaseV8: () => {
    if (!state.connection) throw new Error("Local quota database is not initialized");
    return state.connection;
  },
}));

import { admitQuota, type QuotaPolicy } from "@/server/quotas/quota-admission";
import { contactQuota } from "@/server/quotas/contact-quota";
import { abuseQuotas } from "@/server/quotas/abuse-limits";
import { uploadQuota } from "@/server/quotas/upload-quota";
import { passwordResetQuota } from "@/server/quotas/password-reset-quota";

const minute = 60_000;
// A fixed instant 10 seconds into a minute and 10 seconds into a 15-minute window.
const start = Date.UTC(2026, 11, 2, 12, 0, 10);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const abuseKey = "quota-test-secret";
const hmac = (action: string, subject: string) =>
  createHmac("sha256", abuseKey).update(`bidlane:abuse:${action}:${subject}`).digest("hex");

// Bucket ids live in production collections, so they are written out as
// literals for `start`: minute 29936880 (ends 1796212860000), quarter-hour
// 1995792 (ends 1796213700000), hour 498948 (ends 1796216400000), day 20789.
type PolicyRow = {
  policy: QuotaPolicy;
  subject: string;
  collection: string;
  /** Every bucket one admission creates, sorted. */
  ids: string[];
  /** The first subject budget: its limit and the wait after exhausting it. */
  subjectLimit: number;
  subjectRetryAfter: number;
  /** Each global budget's bucket, limit and wait once full. */
  globals: [id: string, limit: number, retryAfter: number][];
};
const policies: Record<string, PolicyRow> = {
  contact: {
    policy: contactQuota, subject: "alex@example.com", collection: "ContactRateLimit",
    ids: [`email:${sha256("alex@example.com")}:1995792`, "global:29936880"],
    subjectLimit: 3, subjectRetryAfter: 890,
    globals: [["global:29936880", 30, 50]],
  },
  upload: {
    policy: uploadQuota, subject: "seller", collection: "UploadQuota",
    ids: ["global:day:20789", "global:hour:498948", "user:seller:day:20789", "user:seller:hour:498948"],
    subjectLimit: 40, subjectRetryAfter: 3590,
    globals: [["global:hour:498948", 100, 3590], ["global:day:20789", 500, 43190]],
  },
  "password reset": {
    policy: passwordResetQuota, subject: "alex@example.com", collection: "PasswordResetQuota",
    ids: [`email:${sha256("alex@example.com")}:1995792`, "global:29936880"],
    subjectLimit: 3, subjectRetryAfter: 890,
    globals: [["global:29936880", 30, 50]],
  },
  "login abuse": {
    policy: abuseQuotas.login, subject: " Alex@Example.com ", collection: "AbuseQuota",
    ids: [
      "login:global:3600000:1796216400000", "login:global:60000:1796212860000",
      `login:subject:${hmac("login", "alex@example.com")}:900000:1796213700000`,
    ],
    subjectLimit: 10, subjectRetryAfter: 890,
    globals: [["login:global:60000:1796212860000", 100, 50], ["login:global:3600000:1796216400000", 1000, 3590]],
  },
  "registration abuse": {
    policy: abuseQuotas.registration, subject: "alex@example.com", collection: "AbuseQuota",
    ids: [
      "registration:global:3600000:1796216400000", "registration:global:60000:1796212860000",
      `registration:subject:${hmac("registration", "alex@example.com")}:3600000:1796216400000`,
    ],
    subjectLimit: 3, subjectRetryAfter: 3590,
    globals: [["registration:global:60000:1796212860000", 10, 50], ["registration:global:3600000:1796216400000", 100, 3590]],
  },
  "bid abuse": {
    policy: abuseQuotas.bid, subject: "user-1", collection: "AbuseQuota",
    ids: ["bid:global:60000:1796212860000", `bid:subject:${hmac("bid", "user-1")}:60000:1796212860000`],
    subjectLimit: 30, subjectRetryAfter: 50,
    globals: [["bid:global:60000:1796212860000", 600, 50]],
  },
  "comment abuse": {
    policy: abuseQuotas.comment, subject: "user-1", collection: "AbuseQuota",
    ids: [
      "comment:global:60000:1796212860000",
      `comment:subject:${hmac("comment", "user-1")}:3600000:1796216400000`,
      `comment:subject:${hmac("comment", "user-1")}:60000:1796212860000`,
    ],
    subjectLimit: 5, subjectRetryAfter: 50,
    globals: [["comment:global:60000:1796212860000", 120, 50]],
  },
};

// A window-end policy with two subject budgets, so a refusal can be traced to
// the first exhausted budget. It runs on its own store's collection.
const twoBudgets: QuotaPolicy = {
  store: "abuse",
  bucketIds: "window-end",
  subjectIdentity: (subject) => `h-${subject}`,
  global: [{ key: "test:global", limit: 100, windowMs: minute }],
  subject: [
    { key: (subject) => `test:short:${subject}`, limit: 2, windowMs: minute },
    { key: (subject) => `test:long:${subject}`, limit: 3, windowMs: 60 * minute },
  ],
};

const url = process.env.NATIVE_TEST_DATABASE_URL;
describe.skipIf(!url)("quota admission on a local MongoDB replica set", () => {
  let connection: DatabaseV8;
  type Bucket = { _id: string; count: number; expiresAt: Date };
  const buckets = async (collection: string) =>
    (await connection.database.collection<Bucket>(collection).find().sort({ _id: 1 }).toArray()).map((bucket) => ({
      id: bucket._id,
      count: Number(bucket.count),
      expiresAt: bucket.expiresAt,
    }));

  beforeAll(async () => {
    const parsed = new ConnectionString(url!);
    // These tests delete documents and drop this database. Never accept a
    // remote cluster or a non-test database name.
    if (
      parsed.hosts.length !== 1 ||
      !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) ||
      !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)
    ) {
      throw new Error("Native integration tests require a loopback MongoDB URL and a bidlane_test_native_ database");
    }
    // A database of its own, so parallel integration files never share buckets.
    connection = createDatabaseV8(url!.replace(parsed.pathname, `${parsed.pathname}_quota_admission`));
    state.connection = connection;
    await connection.mongoClient.connect();
    // Quota buckets are addressed by _id alone, so no other index is needed.
    await connection.database.dropDatabase();
  }, 30_000);
  beforeEach(async () => {
    for (const collection of ["ContactRateLimit", "AbuseQuota", "UploadQuota", "PasswordResetQuota"]) {
      await connection.database.collection(collection).deleteMany({});
    }
  });
  afterAll(async () => {
    if (connection) {
      await connection.database.dropDatabase();
      await connection.close();
      state.connection = undefined;
    }
  }, 30_000);

  describe("contact form", () => {
    it("admits 3 messages per sender per 15 minutes and refuses the 4th until the window ends", async () => {
      for (let i = 0; i < 3; i++) expect(await admitQuota(contactQuota, "alex@example.com", start)).toEqual({ admitted: true });
      // The 15-minute window started at 12:00:00, so it ends 890 seconds after 12:00:10.
      expect(await admitQuota(contactQuota, "Alex@Example.com", start)).toEqual({ admitted: false, retryAfter: 890 });
      expect(await admitQuota(contactQuota, "other@example.com", start)).toEqual({ admitted: true });
    });

    it("keeps the existing bucket ids and stores no email address", async () => {
      await admitQuota(contactQuota, "alex@example.com", start);
      const minuteIndex = Math.floor(start / minute);
      const quarterIndex = Math.floor(start / (15 * minute));
      expect(await buckets("ContactRateLimit")).toEqual([
        { id: `email:${sha256("alex@example.com")}:${quarterIndex}`, count: 1, expiresAt: new Date((quarterIndex + 1) * 15 * minute) },
        { id: `global:${minuteIndex}`, count: 1, expiresAt: new Date((minuteIndex + 1) * minute) },
      ].sort((a, b) => a.id.localeCompare(b.id)));
      expect(JSON.stringify(await buckets("ContactRateLimit"))).not.toContain("example.com");
    });

    it("carries a live window over from buckets written before the deploy", async () => {
      const quarterIndex = Math.floor(start / (15 * minute));
      await connection.database.collection<Bucket>("ContactRateLimit").insertOne({
        _id: `email:${sha256("alex@example.com")}:${quarterIndex}`,
        count: 3,
        expiresAt: new Date((quarterIndex + 1) * 15 * minute),
      });
      expect(await admitQuota(contactQuota, "alex@example.com", start)).toEqual({ admitted: false, retryAfter: 890 });
    });

    it("admits 30 senders a minute and refuses the 31st without creating a sender bucket", async () => {
      const results = await Promise.all(
        Array.from({ length: 40 }, (_, i) => admitQuota(contactQuota, `sender-${i}@example.com`, start)),
      );
      expect(results.filter((result) => result.admitted)).toHaveLength(30);
      // Concurrent requests can all pass the uncharged check; the global charge still holds the cap.
      expect(results.filter((result) => !result.admitted)).toEqual(Array(10).fill({ admitted: false, retryAfter: 50 }));
      const before = (await buckets("ContactRateLimit")).length;
      expect(await admitQuota(contactQuota, "late@example.com", start)).toEqual({ admitted: false, retryAfter: 50 });
      expect(await buckets("ContactRateLimit")).toHaveLength(before);
    });

    it("never spends the global budget on a sender over their own limit", async () => {
      for (let i = 0; i < 10; i++) await admitQuota(contactQuota, "alex@example.com", start);
      const global = (await buckets("ContactRateLimit")).find((bucket) => bucket.id.startsWith("global:"));
      expect(global?.count).toBe(3);
    });

    it("never reports a retry time below one second at a window edge", async () => {
      const lastMillisecond = Math.ceil(start / (15 * minute)) * 15 * minute - 1;
      for (let i = 0; i < 3; i++) await admitQuota(contactQuota, "alex@example.com", lastMillisecond);
      expect(await admitQuota(contactQuota, "alex@example.com", lastMillisecond)).toEqual({ admitted: false, retryAfter: 1 });
      // Rounds a partial second up rather than down.
      expect(await admitQuota(contactQuota, "alex@example.com", lastMillisecond - 500)).toEqual({ admitted: false, retryAfter: 1 });
      expect(await admitQuota(contactQuota, "alex@example.com", lastMillisecond - 1500)).toEqual({ admitted: false, retryAfter: 2 });
    });

    it("opens a new window when the old one ends and purges the expired buckets", async () => {
      for (let i = 0; i < 4; i++) await admitQuota(contactQuota, "alex@example.com", start);
      const nextQuarter = Math.ceil(start / (15 * minute)) * 15 * minute;
      expect(await admitQuota(contactQuota, "alex@example.com", nextQuarter)).toEqual({ admitted: true });
      const ids = (await buckets("ContactRateLimit")).map((bucket) => bucket.id);
      expect(ids).toEqual([
        `email:${sha256("alex@example.com")}:${nextQuarter / (15 * minute)}`,
        `global:${nextQuarter / minute}`,
      ]);
    });
  });

  describe.each(Object.entries(policies))("%s policy", (_, row) => {
    beforeEach(() => vi.stubEnv("NEXTAUTH_SECRET", abuseKey));
    afterEach(() => vi.unstubAllEnvs());

    it("keeps its live bucket ids", async () => {
      expect(await admitQuota(row.policy, row.subject, start)).toEqual({ admitted: true });
      expect((await buckets(row.collection)).map((bucket) => bucket.id)).toEqual(row.ids);
    });

    it("keeps its subject limit", async () => {
      for (let i = 0; i < row.subjectLimit; i++) {
        expect(await admitQuota(row.policy, row.subject, start)).toEqual({ admitted: true });
      }
      expect(await admitQuota(row.policy, row.subject, start)).toEqual({
        admitted: false,
        retryAfter: row.subjectRetryAfter,
      });
    });

    it("keeps its global limits", async () => {
      const quotas = connection.database.collection<{ _id: string; count: number; expiresAt: Date }>(row.collection);
      for (const [id, limit, retryAfter] of row.globals) {
        await quotas.deleteMany({});
        await quotas.insertOne({ _id: id, count: limit - 1, expiresAt: new Date(start + retryAfter * 1000) });
        expect(await admitQuota(row.policy, row.subject, start)).toEqual({ admitted: true });
        expect(await admitQuota(row.policy, "someone-else", start)).toEqual({ admitted: false, retryAfter });
      }
    });
  });

  describe("window-end bucket ids", () => {
    it("names each bucket by its key and the end of its window", async () => {
      await admitQuota(twoBudgets, "sam", start);
      const minuteEnd = Math.ceil(start / minute) * minute;
      const hourEnd = Math.ceil(start / (60 * minute)) * 60 * minute;
      expect((await buckets("AbuseQuota")).map(({ id, count }) => ({ id, count }))).toEqual([
        { id: `test:global:${minuteEnd}`, count: 1 },
        { id: `test:long:h-sam:${hourEnd}`, count: 1 },
        { id: `test:short:h-sam:${minuteEnd}`, count: 1 },
      ]);
    });

    it("refuses at the first exhausted budget and charges nothing after it", async () => {
      const minuteEnd = Math.ceil(start / minute) * minute;
      const hourEnd = Math.ceil(start / (60 * minute)) * 60 * minute;
      const counts = async () =>
        Object.fromEntries((await buckets("AbuseQuota")).map(({ id, count }) => [id, count]));
      await admitQuota(twoBudgets, "sam", start);
      await admitQuota(twoBudgets, "sam", start);
      // The short budget refuses until its minute ends; neither the long
      // budget nor the global budget is charged for the refusal.
      expect(await admitQuota(twoBudgets, "sam", start)).toEqual({ admitted: false, retryAfter: 50 });
      expect(await counts()).toEqual({
        [`test:global:${minuteEnd}`]: 2,
        [`test:long:h-sam:${hourEnd}`]: 2,
        [`test:short:h-sam:${minuteEnd}`]: 3,
      });
      // In the next minute the long budget's 4th charge refuses until its hour ends.
      expect(await admitQuota(twoBudgets, "sam", minuteEnd)).toEqual({ admitted: true });
      expect(await admitQuota(twoBudgets, "sam", minuteEnd)).toEqual({ admitted: false, retryAfter: 59 * 60 });
      expect(await counts()).toEqual({
        [`test:global:${minuteEnd + minute}`]: 1,
        [`test:long:h-sam:${hourEnd}`]: 4,
        [`test:short:h-sam:${minuteEnd + minute}`]: 2,
      });
    });
  });
});
