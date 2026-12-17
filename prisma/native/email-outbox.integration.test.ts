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
import { randomUUID } from "node:crypto";
import { Long, ObjectId, type Filter } from "mongodb";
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
import { sendRecoveryEmails } from "@/server/notifications/recovery-email-delivery";
import { emailedAs } from "@/domain/notifications/notifications";
import { buildOutbidEmail } from "@/domain/notifications/notification-email";
import type { EmailOutboxStore, LeasedEmail } from "@/domain/email/email-outbox";
import { EmailProviderError } from "@/server/email/email";
import type { EmailBatchSummary } from "@/server/email/email-outbox";
import { resetHash, resetToken } from "@/server/auth/password-reset";
import { installFakeEmail, type FakeEmail } from "@/server/email/testing";
import * as provider from "@/server/platform/native-repositories";
import { logger } from "@/server/platform/logger";
import { makeListing } from "@/app/test/auction-fixtures";

// The Email outbox's delivery guarantees, exercised through its delivery call
// against the real database, once for each way an email stays identical
// across retries: the Notification email kind (saved payload) and the
// recovery email kind (deterministic rebuild). Assertions are on what reached
// the fake provider, each row's stored state and the batch summary.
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
    vi.stubEnv("NEXTAUTH_SECRET", "outbox-test-secret");
    buyer = await repositories.users.create({
      email: "buyer@example.com",
      name: "Buyer",
      emailVerified: new Date(),
      hashedPassword: "bcrypt-hash",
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

  // Recovery emails: one reset for the buyer, requested with different letter case.
  const requestedAddress = "Buyer@Example.com";
  const resetId = resetHash("buyer@example.com");
  const recoveryRows = () => connection.database.collection<{ _id: string }>("RecoveryEmail");
  const rawRecovery = (id: string) =>
    recoveryRows().findOne({ _id: id }, { promoteLongs: false });
  const updateRecovery = (id: string, fields: Record<string, unknown>) =>
    recoveryRows().updateOne({ _id: id }, { $set: fields });
  const updateReset = (fields: Record<string, unknown>) =>
    connection.database
      .collection<{ _id: string }>("PasswordReset")
      .updateOne({ _id: resetId }, { $set: fields });
  async function queueRecovery(kind: "RESET" | "CHANGED" = "RESET") {
    const nonce = "reset-nonce";
    const now = new Date();
    await repositories.passwordResets.replace({
      id: resetId,
      email: "buyer@example.com",
      nonce,
      tokenHash: resetHash(resetToken(resetId, nonce)),
      requestedAt: now,
      expiresAt: new Date(now.getTime() + 30 * 60_000),
      userId: null,
      sessionVersion: null,
      usedAt: null,
    });
    const id = randomUUID();
    await repositories.recoveryEmails.enqueue({
      id,
      email: requestedAddress,
      kind,
      ...(kind === "RESET" ? { resetId, nonce } : {}),
      nextAttemptAt: now,
    });
    return id;
  }
  /** Every stored document, to show what was and was not persisted. */
  async function everything() {
    const documents = [];
    for (const item of await connection.database.listCollections().toArray())
      documents.push(
        ...(await connection.database.collection(item.name).find().toArray()),
      );
    return JSON.stringify(documents);
  }

  const lease = (now: Date, token: string) => ({
    now,
    token,
    lockedUntil: new Date(now.getTime() + 120_000),
  });
  type Repository = Record<string, (...args: unknown[]) => Promise<unknown>>;
  /** Makes `group.method` throw while `failing` returns true for its arguments. */
  function failRepository(
    group: keyof NativeRepositories,
    method: string,
    failing: (...args: unknown[]) => boolean,
  ) {
    const original = provider.getNativeRepositories;
    vi.spyOn(provider, "getNativeRepositories").mockImplementation(() => {
      const result = original();
      const repository = result[group] as unknown as Repository,
        real = repository[method];
      repository[method] = async (...args) => {
        if (failing(...args)) throw new Error("buyer@example.com fault");
        return real(...args);
      };
      return result;
    });
  }

  /** A row's outbox state, whatever its table calls each field. */
  interface RowState {
    status: string;
    attempts: number | null;
    nextAttemptAt: Date | null;
    lockedUntil: Date | null;
    lockToken: string | null;
    lastError: string | null;
    /** Where the deduplication window starts. */
    windowStart: Date | null;
    createdAt: Date;
  }
  type TableRow = { _id: ObjectId | string };
  interface OutboxKind {
    name: string;
    stability: "saved-payload" | "deterministic-rebuild";
    maxAttempts: number;
    /** The backoff after the first and the second retryable failure. */
    backoffMs: [number, number];
    queue(label: string): Promise<string>;
    send(batchSize?: number): Promise<EmailBatchSummary>;
    store(): EmailOutboxStore<LeasedEmail<unknown>, unknown>;
    key(id: string): RegExp;
    table: { name: string; filter(id: string): Filter<TableRow>; fields: Record<keyof RowState, string> };
    repository: keyof NativeRepositories;
    /** Makes every queued email of the kind no longer worth sending. */
    makeIrrelevant(): Promise<unknown>;
    /** A read the kind makes before sending, to fail unexpectedly. */
    readBeforeSend: [keyof NativeRepositories, string];
  }
  const kinds: OutboxKind[] = [
    {
      name: "notification",
      stability: "saved-payload",
      maxAttempts: 8,
      backoffMs: [60_000, 120_000],
      queue: (label) => queue(`outbid:${label}`),
      send: sendNotificationEmails,
      store: () => repositories.notificationEmails as unknown as EmailOutboxStore<LeasedEmail<unknown>, unknown>,
      key: (id) => new RegExp(`^outbid/${id}$`),
      table: {
        name: "Notification",
        filter: (id) => ({ _id: new ObjectId(id) }),
        fields: {
          status: "emailStatus",
          attempts: "emailAttempts",
          nextAttemptAt: "emailNextAttemptAt",
          lockedUntil: "emailLockedUntil",
          lockToken: "emailLockToken",
          lastError: "emailLastError",
          windowStart: "emailFirstAttemptAt",
          createdAt: "createdAt",
        },
      },
      repository: "notificationEmails",
      makeIrrelevant: () => updateListing({ status: "ENDED" }),
      readBeforeSend: ["notificationEmails", "listing"],
    },
    {
      name: "recovery",
      stability: "deterministic-rebuild",
      maxAttempts: 5,
      backoffMs: [30_000, 30_000],
      queue: () => queueRecovery(),
      send: sendRecoveryEmails,
      store: () => repositories.recoveryEmails as unknown as EmailOutboxStore<LeasedEmail<unknown>, unknown>,
      key: (id) => new RegExp(`^recovery/${id}/[a-f0-9]{64}$`),
      table: {
        name: "RecoveryEmail",
        filter: (id) => ({ _id: id }),
        fields: {
          status: "status",
          attempts: "attempts",
          nextAttemptAt: "nextAttemptAt",
          lockedUntil: "lockedUntil",
          lockToken: "lockToken",
          lastError: "lastError",
          windowStart: "createdAt",
          createdAt: "createdAt",
        },
      },
      repository: "recoveryEmails",
      makeIrrelevant: () => updateReset({ usedAt: new Date() }),
      readBeforeSend: ["passwordResets", "find"],
    },
  ];

  describe.each(kinds)("delivery guarantees for $name emails ($stability)", (kind) => {
    const table = () => connection.database.collection<TableRow>(kind.table.name);
    async function row(id: string): Promise<RowState> {
      const document = (await table().findOne(kind.table.filter(id))) as Record<string, unknown> | null;
      if (!document) throw new Error("Row not found");
      const fields = kind.table.fields;
      const value = (field: keyof RowState) => (document[fields[field]] ?? null) as never;
      const attempts = document[fields.attempts];
      return {
        status: value("status"),
        attempts: attempts == null ? null : Long.isLong(attempts) ? attempts.toNumber() : Number(attempts),
        nextAttemptAt: value("nextAttemptAt"),
        lockedUntil: value("lockedUntil"),
        lockToken: value("lockToken"),
        lastError: value("lastError"),
        windowStart: value("windowStart"),
        createdAt: value("createdAt"),
      };
    }
    async function set(id: string, changes: Partial<RowState>) {
      const fields = Object.fromEntries(
        Object.entries(changes).map(([field, value]) => [
          kind.table.fields[field as keyof RowState],
          field === "attempts" ? Long.fromNumber(value as number) : value,
        ]),
      );
      await table().updateOne(kind.table.filter(id), { $set: fields });
    }
    const due = (id: string) => set(id, { nextAttemptAt: new Date(0) });

    it("sends a due email once and records the provider's acceptance", async () => {
      const id = await kind.queue("only");
      expect(await kind.send()).toEqual({
        checked: 1,
        sent: 1,
        skipped: 0,
        retried: 0,
        failed: 0,
        hasMore: false,
      });
      expect(await row(id)).toMatchObject({
        status: "SENT",
        attempts: 1,
        lastError: null,
        lockToken: null,
        lockedUntil: null,
      });
      expect(email.sent).toHaveLength(1);
      expect(email.sent[0].idempotencyKey).toMatch(kind.key(id));
      expect(email.sent[0].message).toMatchObject({
        from: "alerts@bidlane.net",
        to: ["buyer@example.com"],
      });
    });

    it("lets only one competing worker deliver an email", async () => {
      await kind.queue("only");
      const summaries = await Promise.all([kind.send(), kind.send()]);
      expect(summaries.reduce((sum, item) => sum + item.checked, 0)).toBe(1);
      expect(summaries.reduce((sum, item) => sum + item.sent, 0)).toBe(1);
      expect(email.attempted).toHaveLength(1);
    });

    it("fences a stale lease off from reading and finishing after the row was reclaimed", async () => {
      const id = await kind.queue("only"),
        now = new Date(),
        store = kind.store();
      // Queued rows are due from their creation, so make this one due before the stale claim.
      await due(id);
      expect(
        await store.claim(id, lease(new Date(now.getTime() - 120_001), "stale")),
      ).toEqual({ count: 1 });
      expect(await store.claim(id, lease(now, "current"))).toEqual({ count: 1 });
      expect(await store.findLeased(id, "stale")).toBeNull();
      expect(
        await store.finish(id, "stale", { status: "SENT", sentAt: now, providerId: "stale-send" }),
      ).toEqual({ count: 0 });
      expect(await row(id)).toMatchObject({ status: "SENDING", lockToken: "current", attempts: 2 });
      expect(await store.findLeased(id, "current")).toMatchObject({ id, attempts: 2 });
    });

    it("waits for retry eligibility, backs off, and repeats the identical request and provider key", async () => {
      const id = await kind.queue("only");
      email.failNext(new EmailProviderError("network_error", true));
      const before = Date.now();
      expect(await kind.send()).toMatchObject({ retried: 1 });
      const retried = await row(id);
      expect(retried).toMatchObject({ status: "PENDING", lastError: "network_error", lockToken: null });
      expect(retried.nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(before + kind.backoffMs[0]);
      expect(retried.nextAttemptAt!.getTime()).toBeLessThan(Date.now() + kind.backoffMs[0] + 1_000);
      expect(await kind.send()).toMatchObject({ checked: 0 });
      expect(email.attempted).toHaveLength(1);
      await due(id);
      email.failNext(new EmailProviderError("network_error", true));
      const second = Date.now();
      expect(await kind.send()).toMatchObject({ retried: 1 });
      expect((await row(id)).nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(second + kind.backoffMs[1]);
      await due(id);
      expect(await kind.send()).toMatchObject({ sent: 1 });
      expect(email.attempted).toHaveLength(3);
      expect(email.attempted[0].idempotencyKey).toMatch(kind.key(id));
      expect(email.attempted[1]).toEqual(email.attempted[0]);
      expect(email.attempted[2]).toEqual(email.attempted[0]);
      expect(await row(id)).toMatchObject({ status: "SENT", attempts: 3 });
    });

    it("recovers provider acceptance followed by a database failure with the identical request, releasing the row to pending", async () => {
      const id = await kind.queue("only");
      let fail = true;
      failRepository(kind.repository, "finish", (...args) => fail && (args[2] as { status: string }).status === "SENT");
      const before = Date.now();
      expect(await kind.send()).toMatchObject({ checked: 1, sent: 0, failed: 1 });
      const released = await row(id);
      expect(released).toMatchObject({
        status: "PENDING",
        lastError: "unexpected_error",
        lockToken: null,
        attempts: 1,
      });
      expect(released.nextAttemptAt!.getTime()).toBeGreaterThan(before);
      expect(released.nextAttemptAt!.getTime()).toBeLessThanOrEqual(Date.now() + 60_000);
      // Logged without personal data.
      expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(`${kind.name}.email_processing_failed`, {
        id,
        errorType: "Error",
      });
      expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toMatch(/buyer@example\.com/i);
      expect(await kind.send()).toMatchObject({ checked: 0 });
      fail = false;
      await due(id);
      expect(await kind.send()).toMatchObject({ sent: 1 });
      expect(email.attempted).toHaveLength(2);
      expect(email.attempted[1]).toEqual(email.attempted[0]);
      expect(await row(id)).toMatchObject({ status: "SENT", attempts: 2, windowStart: released.windowStart });
    });

    it("leaves a row for lease expiry when even releasing it fails, then recovers it identically", async () => {
      const id = await kind.queue("only");
      let fail = true;
      failRepository(kind.repository, "finish", () => fail);
      expect(await kind.send()).toMatchObject({ failed: 1 });
      expect(await row(id)).toMatchObject({ status: "SENDING" });
      expect(await kind.send()).toMatchObject({ checked: 0 });
      fail = false;
      await set(id, { lockedUntil: new Date(0) });
      expect(await kind.send()).toMatchObject({ sent: 1 });
      expect(email.attempted).toHaveLength(2);
      expect(email.attempted[1]).toEqual(email.attempted[0]);
    });

    it("counts an unexpected failure before sending as an attempt and retries it", async () => {
      const id = await kind.queue("only");
      let fail = true;
      failRepository(...kind.readBeforeSend, () => fail);
      expect(await kind.send()).toMatchObject({ failed: 1 });
      expect(email.attempted).toHaveLength(0);
      expect(await row(id)).toMatchObject({
        status: "PENDING",
        lastError: "unexpected_error",
        attempts: 1,
      });
      fail = false;
      await due(id);
      expect(await kind.send()).toMatchObject({ sent: 1 });
      expect((await row(id)).attempts).toBe(2);
    });

    it("does not resend once the deduplication window has closed", async () => {
      const id = await kind.queue("only");
      email.failNext(new EmailProviderError("network_error", true));
      await kind.send();
      await set(id, {
        windowStart: new Date(Date.now() - 23 * 3600_000 + 60_000),
        nextAttemptAt: new Date(0),
      });
      email.failNext(new EmailProviderError("network_error", true));
      expect(await kind.send()).toMatchObject({ retried: 1 });
      await set(id, {
        windowStart: new Date(Date.now() - 23 * 3600_000),
        nextAttemptAt: new Date(0),
      });
      expect(await kind.send()).toMatchObject({ checked: 1, failed: 1 });
      expect(email.attempted).toHaveLength(2);
      expect(await row(id)).toMatchObject({
        status: "FAILED",
        lastError: "idempotency_window_expired",
        lockToken: null,
      });
    });

    it("fails a row claimed past its attempt limit without sending", async () => {
      const id = await kind.queue("only");
      await set(id, { attempts: kind.maxAttempts });
      expect(await kind.send()).toMatchObject({ failed: 1 });
      expect(email.attempted).toHaveLength(0);
      expect(await row(id)).toMatchObject({
        status: "FAILED",
        lastError: "attempts_exhausted",
        attempts: kind.maxAttempts + 1,
        lockToken: null,
      });
    });

    it.each([false, true])("stops provider errors (retryable=%s) at the last attempt", async (retryable) => {
      const id = await kind.queue("only");
      await set(id, { attempts: kind.maxAttempts - 1 });
      email.failNext(new EmailProviderError(retryable ? "network_error" : "validation_error", retryable));
      expect(await kind.send()).toMatchObject({ failed: 1, retried: 0 });
      expect(await row(id)).toMatchObject({ status: "FAILED", attempts: kind.maxAttempts });
    });

    it("fails a permanent provider error straight away", async () => {
      const id = await kind.queue("only");
      email.failNext(new EmailProviderError("validation_error", false));
      expect(await kind.send()).toMatchObject({ failed: 1, retried: 0 });
      expect(await row(id)).toMatchObject({
        status: "FAILED",
        lastError: "validation_error",
        attempts: 1,
        lockToken: null,
        nextAttemptAt: null,
      });
    });

    it("clears the next attempt time once an email is skipped", async () => {
      const id = await kind.queue("only");
      await kind.makeIrrelevant();
      expect(await kind.send()).toMatchObject({ skipped: 1 });
      expect(await row(id)).toMatchObject({ status: "SKIPPED", nextAttemptAt: null, lockToken: null });
    });

    it("stops the batch after a rate limit and honours the provider's retry-after", async () => {
      const first = await kind.queue("first"),
        second = await kind.queue("second");
      await set(second, { createdAt: new Date((await row(first)).createdAt.getTime() + 1) });
      email.failNext(new EmailProviderError("rate_limit_exceeded", true, 120_000, true));
      expect(await kind.send()).toEqual({
        checked: 1,
        sent: 0,
        skipped: 0,
        retried: 1,
        failed: 0,
        hasMore: true,
      });
      expect((await row(first)).nextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + 115_000);
      expect((await row(second)).attempts).toBe(0);
      expect(email.attempted).toHaveLength(1);
    });

    it("stops claiming once the batch has used its time budget and reports more remaining", async () => {
      const first = await kind.queue("first"),
        second = await kind.queue("second");
      await set(second, { createdAt: new Date((await row(first)).createdAt.getTime() + 1) });
      vi.useFakeTimers({ toFake: ["Date"], now: new Date() });
      email.onSend(() => {
        vi.setSystemTime(Date.now() + 40_000);
      });
      expect(await kind.send()).toEqual({
        checked: 1,
        sent: 1,
        skipped: 0,
        retried: 0,
        failed: 0,
        hasMore: true,
      });
      expect((await row(first)).status).toBe("SENT");
      expect(await row(second)).toMatchObject({ status: "PENDING", attempts: 0 });
    });

    it("claims at most twenty rows per batch", async () => {
      for (let index = 0; index < 21; index += 1) await kind.queue(`${index}`);
      expect(await kind.send(500)).toMatchObject({ checked: 20, sent: 20, hasMore: true });
      expect(await kind.send(0)).toMatchObject({ checked: 1, sent: 1, hasMore: true });
    });

    it("claims nothing while email is not configured", async () => {
      const id = await kind.queue("only");
      email.setSender(null);
      await expect(kind.send()).rejects.toThrow("not configured");
      vi.stubEnv("NEXTAUTH_URL", "");
      email.setSender("alerts@bidlane.net");
      await expect(kind.send()).rejects.toThrow("not configured");
      expect(email.attempted).toHaveLength(0);
      expect(await row(id)).toMatchObject({ status: "PENDING", attempts: 0, lockToken: null });
    });
  });

  describe("saved-payload stability (Notification emails)", () => {
    it("saves the payload before provider HTTP, preserves BSON types, and records acceptance", async () => {
      const id = await queue();
      email.onSend(async (payload) => {
        const saved = (await raw(id))!;
        expect(saved.emailStatus).toBe("SENDING");
        expect(saved.emailPayload).toEqual(payload);
        expect(saved.emailFirstAttemptAt).toBeInstanceOf(Date);
        expect(saved.emailLockToken).toEqual(expect.any(String));
      });
      expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
      const saved = (await raw(id))!;
      expect(saved).toMatchObject({
        userId: new ObjectId(buyer.id),
        emailListingId: new ObjectId(listingId),
        emailAttempts: Long.ONE,
        emailStatus: "SENT",
        emailProviderId: "fake-email-1",
        emailLastError: null,
      });
      expect(saved.emailSentAt).toBeInstanceOf(Date);
      expect(email.sent).toEqual([
        { message: saved.emailPayload, idempotencyKey: `outbid/${id}`, id: "fake-email-1" },
      ]);
    });

    it("fences a stale lease off from saving the payload", async () => {
      const id = await queue(),
        now = new Date();
      const emails = repositories.notificationEmails;
      await update(id, { emailNextAttemptAt: new Date(0) });
      expect(await emails.claim(id, lease(new Date(now.getTime() - 120_001), "stale"))).toEqual({ count: 1 });
      await emails.claim(id, lease(now, "current"));
      const payload = buildOutbidEmail({
        from: "alerts@bidlane.net",
        to: buyer.email!,
        origin: "https://bidlane.net",
        vehicle: "Car",
        listingId,
      });
      expect(await emails.prepare(id, "stale", payload, now)).toEqual({ count: 0 });
      expect(await raw(id)).toMatchObject({ emailLockToken: "current", emailPayload: null });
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
      expect(await sendNotificationEmails()).toMatchObject({ checked: 1, sent: 0, failed: 0 });
      expect(email.attempted).toHaveLength(0);
      expect((await raw(id))?.emailPayload).toBeNull();
    });

    it("reuses exactly the saved payload even after configuration and Listing content change", async () => {
      const id = await queue();
      email.failNext(new EmailProviderError("network_error", true));
      expect(await sendNotificationEmails()).toMatchObject({ retried: 1 });
      const saved = (await raw(id))!;
      email.setSender("changed@example.com");
      vi.stubEnv("NEXTAUTH_URL", "https://changed.example");
      await updateListing({ year: 1999, currentBid: 99_999 });
      await update(id, { emailNextAttemptAt: new Date(0) });
      expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
      expect(email.attempted).toEqual([
        { message: saved.emailPayload, idempotencyKey: `outbid/${id}` },
        { message: saved.emailPayload, idempotencyKey: `outbid/${id}` },
      ]);
      expect((await raw(id))?.emailFirstAttemptAt).toEqual(saved.emailFirstAttemptAt);
    });

    it("measures the deduplication window from the first send attempt, not from creation", async () => {
      const id = await queue();
      email.failNext(new EmailProviderError("network_error", true));
      await sendNotificationEmails();
      await update(id, {
        createdAt: new Date(Date.now() - 48 * 3600_000),
        emailNextAttemptAt: new Date(0),
      });
      expect(await sendNotificationEmails()).toMatchObject({ sent: 1 });
    });
  });

  describe("deterministic-rebuild stability (recovery emails)", () => {
    const resetLink = (text: string) => new URL(text.match(/https:\/\/\S+/)![0]);
    const token = () => resetToken(resetId, "reset-nonce");

    it("sends a reset link to the one matching account's stored address and binds the reset to it", async () => {
      const id = await queueRecovery();
      expect(await sendRecoveryEmails()).toMatchObject({ sent: 1 });
      const [{ message, idempotencyKey }] = email.sent;
      expect(message).toMatchObject({
        from: "alerts@bidlane.net",
        to: ["buyer@example.com"],
        subject: "Reset your BidLane password",
      });
      const link = resetLink(message.text);
      expect(link.origin).toBe("https://bidlane.net");
      expect(link.pathname).toBe("/reset-password");
      expect(link.search).toBe("");
      expect(new URLSearchParams(link.hash.slice(1)).get("token")).toBe(token());
      expect(idempotencyKey).toMatch(new RegExp(`^recovery/${id}/[a-f0-9]{64}$`));
      expect(
        await connection.database.collection<{ _id: string }>("PasswordReset").findOne({ _id: resetId }),
      ).toMatchObject({ userId: new ObjectId(buyer.id), sessionVersion: "" });
    });

    it("never persists the email or its reset link, before, during or after sending", async () => {
      const id = await queueRecovery();
      const secrets = (stored: string) => {
        expect(stored).not.toContain(token());
        expect(stored).not.toContain("reset-password");
        expect(stored).not.toContain("Reset your BidLane password");
      };
      email.onSend(async () => secrets(await everything()));
      email.failNext(new EmailProviderError("network_error", true));
      expect(await sendRecoveryEmails()).toMatchObject({ retried: 1 });
      secrets(await everything());
      await updateRecovery(id, { nextAttemptAt: new Date(0) });
      expect(await sendRecoveryEmails()).toMatchObject({ sent: 1 });
      secrets(await everything());
      expect(email.attempted).toHaveLength(2);
      expect(await rawRecovery(id)).not.toHaveProperty("payload");
    });

    it("gives a rebuild that changed a new provider key instead of a silent duplicate", async () => {
      const id = await queueRecovery();
      email.failNext(new EmailProviderError("network_error", true));
      await sendRecoveryEmails();
      vi.stubEnv("NEXTAUTH_URL", "https://changed.example");
      await updateRecovery(id, { nextAttemptAt: new Date(0) });
      expect(await sendRecoveryEmails()).toMatchObject({ sent: 1 });
      const [first, second] = email.attempted;
      expect(resetLink(second.message.text).origin).toBe("https://changed.example");
      expect(second.idempotencyKey).toMatch(new RegExp(`^recovery/${id}/[a-f0-9]{64}$`));
      expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
    });

    it.each([
      [
        "a legacy account whose address differs only by case",
        async () => {
          await connection.database.collection("User").insertOne({
            email: "BUYER@example.com",
            hashedPassword: "other-hash",
            sessionVersion: null,
          });
        },
        "no_eligible_account",
      ],
      ["a connected-only account", () => updateUser({ hashedPassword: null }), "no_eligible_account"],
      ["a reset replaced by a newer request", () => updateReset({ nonce: "newer-nonce" }), "reset_superseded"],
      ["a used reset", () => updateReset({ usedAt: new Date() }), "reset_used"],
      ["an expired reset", () => updateReset({ expiresAt: new Date(Date.now() - 1) }), "reset_expired"],
      ["a reset whose token hash does not match", () => updateReset({ tokenHash: "tampered" }), "token_mismatch"],
    ])("skips %s without sending", async (_, arrange, reason) => {
      const id = await queueRecovery();
      await arrange();
      expect(await sendRecoveryEmails()).toMatchObject({ checked: 1, skipped: 1 });
      expect(email.attempted).toHaveLength(0);
      expect(await rawRecovery(id)).toMatchObject({ status: "SKIPPED", lastError: reason });
    });

    it("skips a retry once the password changed after the reset was bound", async () => {
      const id = await queueRecovery();
      email.failNext(new EmailProviderError("network_error", true));
      expect(await sendRecoveryEmails()).toMatchObject({ retried: 1 });
      await updateUser({ sessionVersion: "after-password-change" });
      await updateRecovery(id, { nextAttemptAt: new Date(0) });
      expect(await sendRecoveryEmails()).toMatchObject({ skipped: 1 });
      expect(email.attempted).toHaveLength(1);
      expect(await rawRecovery(id)).toMatchObject({ status: "SKIPPED", lastError: "account_changed" });
    });

    it("sends a password-changed notice to the queued address without any reset", async () => {
      const id = await queueRecovery("CHANGED");
      await connection.database.collection("PasswordReset").deleteMany({});
      expect(await sendRecoveryEmails()).toMatchObject({ sent: 1 });
      const [{ message, idempotencyKey }] = email.sent;
      expect(message).toMatchObject({ to: [requestedAddress], subject: "Your BidLane password was changed" });
      expect(JSON.stringify(message)).not.toMatch(/token|reset-password/);
      expect(idempotencyKey).toMatch(new RegExp(`^recovery/${id}/[a-f0-9]{64}$`));
    });

    it("deletes expired resets and old completed rows before delivering, keeping recent ones", async () => {
      const recent = await queueRecovery();
      const day = 86_400_000;
      await connection.database.collection<{ _id: string; expiresAt: Date }>("PasswordReset").insertOne({
        _id: "stale-reset",
        expiresAt: new Date(Date.now() - 2 * day),
      });
      await connection.database.collection<{ _id: string; status: string; createdAt: Date }>("RecoveryEmail").insertMany([
        { _id: "old-sent", status: "SENT", createdAt: new Date(Date.now() - 31 * day) },
        { _id: "recent-sent", status: "SENT", createdAt: new Date(Date.now() - 29 * day) },
      ]);
      expect(await sendRecoveryEmails()).toMatchObject({ sent: 1 });
      expect(
        await connection.database.collection<{ _id: string }>("PasswordReset").findOne({ _id: "stale-reset" }),
      ).toBeNull();
      expect(await rawRecovery("old-sent")).toBeNull();
      expect(await rawRecovery("recent-sent")).not.toBeNull();
      expect(await rawRecovery(recent)).toMatchObject({ status: "SENT" });
    });

    it("touches nothing without the token derivation secret", async () => {
      const id = await queueRecovery();
      vi.stubEnv("NEXTAUTH_SECRET", "");
      await expect(sendRecoveryEmails()).rejects.toThrow("not configured");
      expect(email.attempted).toHaveLength(0);
      expect(await rawRecovery(id)).toMatchObject({ status: "PENDING", attempts: Long.ZERO });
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

    it.each([
      ["disabled", "email_disabled_or_missing"],
      ["recipient-changed", "recipient_changed"],
      ["ended", "alert_no_longer_relevant"],
    ])(
      "skips a %s retry with its own reason even after the deduplication window closed",
      async (scenario, reason) => {
        const id = await queue();
        email.failNext(new EmailProviderError("network_error", true));
        await sendNotificationEmails();
        await update(id, {
          emailFirstAttemptAt: new Date(Date.now() - 24 * 3600_000),
          emailNextAttemptAt: new Date(0),
        });
        if (scenario === "disabled") await updateUser({ outbidEmailsEnabled: false });
        if (scenario === "recipient-changed") await updateUser({ email: "new@example.com" });
        if (scenario === "ended") await updateListing({ status: "ENDED" });
        expect(await sendNotificationEmails()).toMatchObject({ skipped: 1, failed: 0 });
        expect(email.attempted).toHaveLength(1);
        expect(await raw(id)).toMatchObject({ emailStatus: "SKIPPED", emailLastError: reason });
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
                    reviewEmailsEnabled: "",
                    auctionStartEmailsEnabled: "",
                    auctionResultEmailsEnabled: "",
                    savedSearchEmailsEnabled: "",
                    completionEmailsEnabled: "",
                  },
                }
              : {
                  $set: {
                    outbidEmailsEnabled: null,
                    endingSoonEmailsEnabled: null,
                    reviewEmailsEnabled: null,
                    auctionStartEmailsEnabled: null,
                    auctionResultEmailsEnabled: null,
                    savedSearchEmailsEnabled: null,
                    completionEmailsEnabled: null,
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
          reviewEmailsEnabled: true,
          auctionStartEmailsEnabled: false,
          savedSearchEmailsEnabled: false,
          completionEmailsEnabled: false,
          auctionResultEmailsEnabled: true,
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
