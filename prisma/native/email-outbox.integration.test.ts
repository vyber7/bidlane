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
}));
vi.mock("@/server/platform/prismadb-v8", () => ({
  getDatabaseV8: () => {
    if (!state.connection)
      throw new Error("Local email outbox database is not initialized");
    return state.connection;
  },
}));
vi.mock("@/server/platform/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));
import { sendNotificationEmails } from "@/server/notifications/notification-email-delivery";
import { emailedAs } from "@/domain/notifications/notifications";
import { buildOutbidEmail } from "@/domain/notifications/outbid-email";
import { EmailProviderError } from "@/server/email/email";
import { installFakeEmail, type FakeEmail } from "@/server/email/testing";
import * as provider from "@/server/platform/native-repositories";
import { logger } from "@/server/platform/logger";
import { makeListing } from "@/app/test/auction-fixtures";

// The Email outbox's delivery guarantees, exercised through its delivery call
// for the Notification email kind (saved-payload stability) against the real
// database. Assertions are on what reached the fake provider, each row's
// stored state and the batch summary.
const url = process.env.NATIVE_TEST_DATABASE_URL;
describe.skipIf(!url)("the Email outbox on a local replica set", () => {
  let connection: DatabaseV8, repositories: NativeRepositories;
  let email: FakeEmail;
  let buyer: AuthUser, other: AuthUser, listingId: string;
  const createdAt = new Date("2026-01-01T12:00:00Z");
  beforeAll(async () => {
    const parsed = new ConnectionString(url!);
    if (
      parsed.hosts.length !== 1 ||
      !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) ||
      !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)
    )
      throw new Error(
        "Email outbox tests require a loopback bidlane_test_native_ database",
      );
    parsed.pathname += "_email_outbox";
    connection = createDatabaseV8(parsed.toString());
    state.connection = connection;
    await connection.mongoClient.connect();
    await connection.database.dropDatabase();
    await ensureNativeIndexes(connection.database);
    repositories = createNativeRepositories(connection.database);
  }, 30_000);
  beforeEach(async () => {
    vi.clearAllMocks();
    email = installFakeEmail({ from: "alerts@bidlane.net" });
    for (const item of await connection.database.listCollections().toArray())
      await connection.database.collection(item.name).deleteMany({});
    vi.stubEnv("NEXTAUTH_URL", "https://bidlane.net");
    buyer = await repositories.users.create({
      email: "buyer@example.com",
      name: "Buyer",
      emailVerified: new Date(),
    });
    other = await repositories.users.create({
      email: "other@example.com",
      name: "Other",
      emailVerified: new Date(),
    });
    listingId = new ObjectId().toHexString();
    const { id, ...fields } = makeListing({
      id: listingId,
      userId: other.id,
      highestBidderId: other.id,
      auctionEndsAt: new Date(Date.now() + 3600_000),
    });
    await connection.database.collection("Listing").insertOne({
      ...fields,
      _id: new ObjectId(id),
      userId: new ObjectId(other.id),
      highestBidderId: new ObjectId(other.id),
      watchersIds: [new ObjectId(buyer.id)],
      biddersIds: [],
    });
  });
  afterEach(() => {
    email.uninstall();
    vi.useRealTimers();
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

  const collection = () => connection.database.collection("Notification");
  const raw = (id: string) =>
    collection().findOne({ _id: new ObjectId(id) }, { promoteLongs: false });
  const update = (id: string, fields: Record<string, unknown>) =>
    collection().updateOne({ _id: new ObjectId(id) }, { $set: fields });
  const updateUser = (fields: Record<string, unknown>) =>
    connection.database
      .collection("User")
      .updateOne({ _id: new ObjectId(buyer.id) }, { $set: fields });
  const updateListing = (fields: Record<string, unknown>) =>
    connection.database
      .collection("Listing")
      .updateOne({ _id: new ObjectId(listingId) }, { $set: fields });
  async function queue(
    eventKey = "outbid:fixture",
    kind: "bid" | "auction" = "bid",
  ) {
    await repositories.notifications.insertOnce({
      userId: buyer.id,
      eventKey,
      ...emailedAs(kind === "bid" ? "outbid" : "endingSoon", { id: listingId }),
      title: "Outbid",
      message: "A new bid",
      href: `/listing/${listingId}`,
      actionLabel: "Open",
      tone: "warning",
      createdAt,
    });
    return (await collection().findOne({
      userId: new ObjectId(buyer.id),
      eventKey,
    }))!._id.toHexString();
  }
  const lease = (now: Date, token: string) => ({
    now,
    token,
    lockedUntil: new Date(now.getTime() + 120_000),
  });
  /** Makes the Notification table's `finish` throw for the outcomes `failing` picks. */
  function failFinish(failing: (status: string) => boolean) {
    const original = provider.getNativeRepositories;
    vi.spyOn(provider, "getNativeRepositories").mockImplementation(() => {
      const result = original(),
        finish = result.notificationEmails.finish;
      result.notificationEmails.finish = async (...args) => {
        if (failing(args[2].status)) throw new Error("buyer@example.com fault");
        return finish(...args);
      };
      return result;
    });
  }

  it("saves the payload before provider HTTP, preserves BSON types, and records acceptance", async () => {
    const id = await queue();
    email.onSend(async (payload) => {
      const saved = (await raw(id))!;
      expect(saved.emailStatus).toBe("SENDING");
      expect(saved.emailPayload).toEqual(payload);
      expect(saved.emailFirstAttemptAt).toBeInstanceOf(Date);
      expect(saved.emailLockToken).toEqual(expect.any(String));
    });
    expect(await sendNotificationEmails()).toEqual({
      checked: 1,
      sent: 1,
      skipped: 0,
      retried: 0,
      failed: 0,
      hasMore: false,
    });
    const saved = (await raw(id))!;
    expect(saved).toMatchObject({
      userId: new ObjectId(buyer.id),
      emailListingId: new ObjectId(listingId),
      emailAttempts: Long.ONE,
      emailStatus: "SENT",
      emailProviderId: "fake-email-1",
      emailLastError: null,
      emailLockToken: null,
      emailLockedUntil: null,
    });
    expect(saved.emailSentAt).toBeInstanceOf(Date);
    expect(email.sent).toEqual([
      {
        message: saved.emailPayload,
        idempotencyKey: `outbid/${id}`,
        id: "fake-email-1",
      },
    ]);
    expect(saved.emailPayload).toMatchObject({
      from: "alerts@bidlane.net",
      to: ["buyer@example.com"],
    });
  });

  it("lets only one competing worker deliver an email", async () => {
    await queue();
    const summaries = await Promise.all([
      sendNotificationEmails(),
      sendNotificationEmails(),
    ]);
    expect(summaries.reduce((sum, item) => sum + item.checked, 0)).toBe(1);
    expect(summaries.reduce((sum, item) => sum + item.sent, 0)).toBe(1);
    expect(email.attempted).toHaveLength(1);
  });

  it("fences a stale lease off from reading, saving and finishing after the row was reclaimed", async () => {
    const id = await queue(),
      now = new Date();
    const emails = repositories.notificationEmails;
    expect(
      await emails.claim(id, lease(new Date(now.getTime() - 120_001), "stale")),
    ).toEqual({ count: 1 });
    expect(await emails.claim(id, lease(now, "current"))).toEqual({
      count: 1,
    });
    const payload = buildOutbidEmail({
      from: "alerts@bidlane.net",
      to: buyer.email!,
      origin: "https://bidlane.net",
      vehicle: "Car",
      listingId,
    });
    expect(await emails.findLeased(id, "stale")).toBeNull();
    expect(await emails.prepare(id, "stale", payload, now)).toEqual({
      count: 0,
    });
    expect(
      await emails.finish(id, "stale", {
        status: "SENT",
        sentAt: now,
        providerId: "stale-send",
      }),
    ).toEqual({ count: 0 });
    expect(await raw(id)).toMatchObject({
      emailStatus: "SENDING",
      emailLockToken: "current",
      emailPayload: null,
      emailAttempts: Long.fromNumber(2),
    });
    expect(await emails.findLeased(id, "current")).toMatchObject({
      id,
      attempts: 2,
    });
  });

  it("does not send after losing its lease while saving the payload", async () => {
    const id = await queue();
    const original = provider.getNativeRepositories;
    vi.spyOn(provider, "getNativeRepositories").mockImplementation(() => {
      const result = original(),
        prepare = result.notificationEmails.prepare;
      result.notificationEmails.prepare = async (...args) => {
        await update(id, { emailLockToken: "another worker" });
        return prepare(...args);
      };
      return result;
    });
    expect(await sendNotificationEmails()).toMatchObject({
      checked: 1,
      sent: 0,
      failed: 0,
    });
    expect(email.attempted).toHaveLength(0);
    expect((await raw(id))?.emailPayload).toBeNull();
  });

  it("waits for retry eligibility, backs off, and reuses exactly the saved payload and provider key", async () => {
    const id = await queue();
    email.failNext(new EmailProviderError("network_error", true));
    const before = Date.now();
    expect(await sendNotificationEmails()).toMatchObject({ retried: 1 });
    const saved = (await raw(id))!;
    expect(saved).toMatchObject({
      emailStatus: "PENDING",
      emailLastError: "network_error",
    });
    expect(saved.emailNextAttemptAt.getTime()).toBeGreaterThanOrEqual(
      before + 60_000,
    );
    expect(saved.emailNextAttemptAt.getTime()).toBeLessThan(
      Date.now() + 61_000,
    );
    expect(await sendNotificationEmails()).toMatchObject({ checked: 0 });
    expect(email.attempted).toHaveLength(1);
    // Neither new configuration nor new Listing content changes a retry.
    email.setSender("changed@example.com");
    vi.stubEnv("NEXTAUTH_URL", "https://changed.example");
    await updateListing({ year: 1999, currentBid: 99_999 });
    await update(id, { emailNextAttemptAt: new Date(0) });
    email.failNext(new EmailProviderError("network_error", true));
    const second = Date.now();
    expect(await sendNotificationEmails()).toMatchObject({ retried: 1 });
    // The second failure backs off twice as long.
    expect(
      (await raw(id))!.emailNextAttemptAt.getTime(),
    ).toBeGreaterThanOrEqual(second + 120_000);
    await update(id, { emailNextAttemptAt: new Date(0) });
    expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
    expect(email.attempted).toEqual([
      { message: saved.emailPayload, idempotencyKey: `outbid/${id}` },
      { message: saved.emailPayload, idempotencyKey: `outbid/${id}` },
      { message: saved.emailPayload, idempotencyKey: `outbid/${id}` },
    ]);
    expect((await raw(id))?.emailFirstAttemptAt).toEqual(
      saved.emailFirstAttemptAt,
    );
  });

  it("recovers provider acceptance followed by a database failure with the identical request, releasing the row to pending", async () => {
    const id = await queue();
    let fail = true;
    failFinish((status) => fail && status === "SENT");
    const before = Date.now();
    expect(await sendNotificationEmails()).toMatchObject({
      checked: 1,
      sent: 0,
      failed: 1,
    });
    const released = (await raw(id))!;
    expect(released).toMatchObject({
      emailStatus: "PENDING",
      emailLastError: "unexpected_error",
      emailLockToken: null,
      emailAttempts: Long.ONE,
    });
    expect(released.emailPayload).not.toBeNull();
    expect(released.emailNextAttemptAt.getTime()).toBeGreaterThan(before);
    expect(released.emailNextAttemptAt.getTime()).toBeLessThanOrEqual(
      Date.now() + 60_000,
    );
    // Logged without personal data.
    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(
      "notification.email_processing_failed",
      { id, errorType: "Error" },
    );
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
      "buyer@example.com",
    );
    expect(await sendNotificationEmails()).toMatchObject({ checked: 0 });
    fail = false;
    await update(id, { emailNextAttemptAt: new Date(0) });
    expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
    expect(email.attempted[1]).toEqual(email.attempted[0]);
    expect(await raw(id)).toMatchObject({
      emailStatus: "SENT",
      emailAttempts: Long.fromNumber(2),
      emailFirstAttemptAt: released.emailFirstAttemptAt,
    });
  });

  it("leaves a row for lease expiry when even releasing it fails, then recovers it identically", async () => {
    const id = await queue();
    let fail = true;
    failFinish(() => fail);
    expect(await sendNotificationEmails()).toMatchObject({ failed: 1 });
    expect(await raw(id)).toMatchObject({ emailStatus: "SENDING" });
    expect(await sendNotificationEmails()).toMatchObject({ checked: 0 });
    fail = false;
    await update(id, { emailLockedUntil: new Date(0) });
    expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
    expect(email.attempted).toHaveLength(2);
    expect(email.attempted[1]).toEqual(email.attempted[0]);
  });

  it("counts an unexpected failure before sending as an attempt and retries it", async () => {
    const id = await queue();
    const original = provider.getNativeRepositories;
    let fail = true;
    vi.spyOn(provider, "getNativeRepositories").mockImplementation(() => {
      const result = original(),
        listing = result.notificationEmails.listing;
      result.notificationEmails.listing = async (...args) => {
        if (fail) throw new Error("Local listing fault");
        return listing(...args);
      };
      return result;
    });
    expect(await sendNotificationEmails()).toMatchObject({ failed: 1 });
    expect(email.attempted).toHaveLength(0);
    expect(await raw(id)).toMatchObject({
      emailStatus: "PENDING",
      emailLastError: "unexpected_error",
      emailAttempts: Long.ONE,
    });
    fail = false;
    await update(id, { emailNextAttemptAt: new Date(0) });
    expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
    expect((await raw(id))?.emailAttempts).toEqual(Long.fromNumber(2));
  });

  it("does not resend once the deduplication window since the first attempt has closed", async () => {
    const id = await queue();
    email.failNext(new EmailProviderError("network_error", true));
    await sendNotificationEmails();
    // Measured from the first send attempt, not from creation.
    await update(id, {
      createdAt: new Date(Date.now() - 48 * 3600_000),
      emailFirstAttemptAt: new Date(Date.now() - 23 * 3600_000 + 60_000),
      emailNextAttemptAt: new Date(0),
    });
    email.failNext(new EmailProviderError("network_error", true));
    expect(await sendNotificationEmails()).toMatchObject({ retried: 1 });
    await update(id, {
      emailFirstAttemptAt: new Date(Date.now() - 23 * 3600_000),
      emailNextAttemptAt: new Date(0),
    });
    expect(await sendNotificationEmails()).toMatchObject({
      checked: 1,
      failed: 1,
    });
    expect(email.attempted).toHaveLength(2);
    expect(await raw(id)).toMatchObject({
      emailStatus: "FAILED",
      emailLastError: "idempotency_window_expired",
      emailLockToken: null,
    });
  });

  it("fails a row claimed past its attempt limit without sending", async () => {
    const id = await queue();
    await update(id, { emailAttempts: Long.fromNumber(8) });
    expect(await sendNotificationEmails()).toMatchObject({ failed: 1 });
    expect(email.attempted).toHaveLength(0);
    expect(await raw(id)).toMatchObject({
      emailStatus: "FAILED",
      emailLastError: "attempts_exhausted",
      emailAttempts: Long.fromNumber(9),
      emailLockToken: null,
    });
  });

  it.each([false, true])(
    "stops provider errors (retryable=%s) at the eighth attempt",
    async (retryable) => {
      const id = await queue();
      await update(id, { emailAttempts: Long.fromNumber(7) });
      email.failNext(
        new EmailProviderError(
          retryable ? "network_error" : "validation_error",
          retryable,
        ),
      );
      expect(await sendNotificationEmails()).toMatchObject({
        failed: 1,
        retried: 0,
      });
      expect(await raw(id)).toMatchObject({
        emailStatus: "FAILED",
        emailAttempts: Long.fromNumber(8),
      });
    },
  );

  it("fails a permanent provider error straight away", async () => {
    const id = await queue();
    email.failNext(new EmailProviderError("validation_error", false));
    expect(await sendNotificationEmails()).toMatchObject({
      failed: 1,
      retried: 0,
    });
    expect(await raw(id)).toMatchObject({
      emailStatus: "FAILED",
      emailLastError: "validation_error",
      emailAttempts: Long.ONE,
      emailNextAttemptAt: null,
    });
  });

  it("stops the batch after a rate limit and honours the provider's retry-after", async () => {
    const first = await queue("outbid:first"),
      second = await queue("outbid:second");
    await update(second, { createdAt: new Date(createdAt.getTime() + 1) });
    email.failNext(
      new EmailProviderError("rate_limit_exceeded", true, 120_000, true),
    );
    expect(await sendNotificationEmails()).toEqual({
      checked: 1,
      sent: 0,
      skipped: 0,
      retried: 1,
      failed: 0,
      hasMore: true,
    });
    expect((await raw(first))!.emailNextAttemptAt.getTime()).toBeGreaterThan(
      Date.now() + 115_000,
    );
    expect((await raw(second))?.emailAttempts).toEqual(Long.ZERO);
    expect(email.attempted).toHaveLength(1);
  });

  it("stops claiming once the batch has used its time budget and reports more remaining", async () => {
    const first = await queue("outbid:first"),
      second = await queue("outbid:second");
    await update(second, { createdAt: new Date(createdAt.getTime() + 1) });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date() });
    email.onSend(() => {
      vi.setSystemTime(Date.now() + 40_000);
    });
    expect(await sendNotificationEmails()).toEqual({
      checked: 1,
      sent: 1,
      skipped: 0,
      retried: 0,
      failed: 0,
      hasMore: true,
    });
    expect((await raw(first))?.emailStatus).toBe("SENT");
    expect(await raw(second)).toMatchObject({
      emailStatus: "PENDING",
      emailAttempts: Long.ZERO,
    });
  });

  it("claims at most twenty rows per batch", async () => {
    for (let index = 0; index < 21; index += 1)
      await queue(`outbid:${index}`);
    expect(await sendNotificationEmails(500)).toMatchObject({
      checked: 20,
      sent: 20,
      hasMore: true,
    });
    expect(await sendNotificationEmails(0)).toMatchObject({
      checked: 1,
      sent: 1,
      hasMore: true,
    });
  });

  it("claims nothing while email is not configured", async () => {
    const id = await queue();
    email.setSender(null);
    await expect(sendNotificationEmails()).rejects.toThrow("not configured");
    vi.stubEnv("NEXTAUTH_URL", "");
    email.setSender("alerts@bidlane.net");
    await expect(sendNotificationEmails()).rejects.toThrow("not configured");
    expect(email.attempted).toHaveLength(0);
    expect(await raw(id)).toMatchObject({
      emailStatus: "PENDING",
      emailAttempts: Long.ZERO,
      emailLockToken: null,
    });
  });

  describe("the Notification email kind", () => {
    it.each(["disabled", "no-email", "read", "leading", "ended", "closing"])(
      "skips a %s outbid alert before sending",
      async (scenario) => {
        const id = await queue();
        if (scenario === "disabled")
          await updateUser({ outbidEmailsEnabled: false });
        if (scenario === "no-email") await updateUser({ email: null });
        if (scenario === "read") await update(id, { readAt: new Date() });
        if (scenario === "leading")
          await updateListing({ highestBidderId: new ObjectId(buyer.id) });
        if (scenario === "ended") await updateListing({ status: "ENDED" });
        if (scenario === "closing")
          await updateListing({ auctionEndsAt: new Date(0) });
        expect(await sendNotificationEmails()).toMatchObject({ skipped: 1 });
        expect(email.attempted).toHaveLength(0);
        expect((await raw(id))?.emailStatus).toBe("SKIPPED");
      },
    );

    it.each([
      ["outbid", "bid"],
      ["ending-soon", "auction"],
    ] as const)(
      "skips a %s retry once its Auction has ended, keeping the saved content",
      async (namespace, kind) => {
        const id = await queue(`${namespace}:${listingId}`, kind);
        email.failNext(new EmailProviderError("network_error", true));
        expect(await sendNotificationEmails()).toMatchObject({ retried: 1 });
        const saved = (await raw(id))!;
        expect(email.attempted[0].idempotencyKey).toBe(`${namespace}/${id}`);
        await update(id, { emailNextAttemptAt: new Date(0) });
        await updateListing({ status: "ENDED", result: "SOLD" });
        expect(await sendNotificationEmails()).toMatchObject({ skipped: 1 });
        expect(email.attempted).toHaveLength(1);
        expect(await raw(id)).toMatchObject({
          emailStatus: "SKIPPED",
          emailLastError: "alert_no_longer_relevant",
          emailPayload: saved.emailPayload,
        });
      },
    );

    it("skips a retry once the recipient's address changed", async () => {
      const id = await queue();
      email.failNext(new EmailProviderError("network_error", true));
      await sendNotificationEmails();
      await updateUser({ email: "new@example.com" });
      await update(id, { emailNextAttemptAt: new Date(0) });
      expect(await sendNotificationEmails()).toMatchObject({ skipped: 1 });
      expect(email.attempted).toHaveLength(1);
      expect(await raw(id)).toMatchObject({
        emailStatus: "SKIPPED",
        emailLastError: "recipient_changed",
      });
    });

    it("sends a reminder to the audience its builder chose, choosing the policy by kind rather than event key", async () => {
      const id = await queue("reminder-fixture", "auction");
      await updateListing({ watchersIds: [] });
      expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
      expect(email.sent[0]).toMatchObject({
        idempotencyKey: `ending-soon/${id}`,
        message: { subject: expect.stringMatching(/^Auction ending soon/) },
      });
    });

    it("honours reminder preferences independently of outbid preferences", async () => {
      await queue(`ending-soon:${listingId}`, "auction");
      await updateUser({
        outbidEmailsEnabled: false,
        endingSoonEmailsEnabled: true,
      });
      expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
      await queue(`ending-soon:${listingId}:disabled`, "auction");
      await updateUser({ endingSoonEmailsEnabled: false });
      expect(await sendNotificationEmails()).toMatchObject({ skipped: 1 });
      expect(email.attempted).toHaveLength(1);
    });

    it.each(["missing", "null"])(
      "keeps default email preferences for %s legacy fields",
      async (kind) => {
        const id = await queue();
        await connection.database
          .collection("User")
          .updateOne(
            { _id: new ObjectId(buyer.id) },
            kind === "missing"
              ? {
                  $unset: {
                    outbidEmailsEnabled: "",
                    endingSoonEmailsEnabled: "",
                  },
                }
              : {
                  $set: {
                    outbidEmailsEnabled: null,
                    endingSoonEmailsEnabled: null,
                  },
                },
          );
        await repositories.notificationEmails.claim(id, lease(new Date(), "t"));
        expect(
          (await repositories.notificationEmails.findLeased(id, "t"))
            ?.recipient,
        ).toEqual({
          email: buyer.email,
          outbidEmailsEnabled: true,
          endingSoonEmailsEnabled: true,
        });
        await update(id, { emailLockedUntil: new Date(0) });
        expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
      },
    );
  });

  it.each(["PENDING", "SENDING"] as const)(
    "excludes missing and includes explicit-null eligibility dates for %s rows",
    async (status) => {
      const id = await queue(),
        field =
          status === "PENDING" ? "emailNextAttemptAt" : "emailLockedUntil",
        now = new Date();
      for (const kind of ["missing", "null"]) {
        await update(id, { emailStatus: status });
        await collection().updateOne(
          { _id: new ObjectId(id) },
          kind === "missing"
            ? { $unset: { [field]: "" } }
            : { $set: { [field]: null } },
        );
        const candidates = await repositories.notificationEmails.candidates(
          now,
          20,
        );
        expect(candidates).toEqual(kind === "missing" ? [] : [{ id }]);
      }
    },
  );

  it.each(["missing", "null"])(
    "keeps Prisma's increment/read behaviour for a %s attempt counter",
    async (kind) => {
      const id = await queue();
      await collection().updateOne(
        { _id: new ObjectId(id) },
        kind === "missing"
          ? { $unset: { emailAttempts: "" } }
          : { $set: { emailAttempts: null } },
      );
      expect(
        await repositories.notificationEmails.claim(
          id,
          lease(new Date(), "legacy"),
        ),
      ).toEqual({ count: 1 });
      expect((await raw(id))?.emailAttempts).toBeNull();
      expect(
        (await repositories.notificationEmails.findLeased(id, "legacy"))
          ?.attempts,
      ).toBe(0);
    },
  );
});
