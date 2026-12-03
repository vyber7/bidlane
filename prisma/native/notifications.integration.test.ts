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
  trigger: vi.fn(),
}));
const sessions = new AsyncLocalStorage<{ user: { email: string } } | null>();
vi.mock("@/server/platform/prismadb-v8", () => ({
  getDatabaseV8: () => {
    if (!state.connection)
      throw new Error("Local notification database is not initialized");
    return state.connection;
  },
}));
vi.mock("@/server/queries/getSession", () => ({
  getSession: async () => sessions.getStore() ?? null,
}));
vi.mock("@/server/platform/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));
import { GET, PATCH } from "@/app/api/notifications/route";
import { getNotificationFeed } from "@/server/queries/notifications";
import { installServerTransport } from "@/server/realtime/server";

// Real-time updates reach the spy through the event channel's transport,
// with the same wire arguments Pusher receives.
installServerTransport({
  send: (channel, event, payload) => state.trigger(channel.name, event, payload),
  authorize: () => ({}),
});

async function loadFeed(...args: Parameters<typeof getNotificationFeed>) {
  const outcome = await getNotificationFeed(...args);
  if (!outcome.ok) throw new Error(outcome.reason);
  return outcome.feed;
}

const url = process.env.NATIVE_TEST_DATABASE_URL;
describe.skipIf(!url)(
  "native notification reads on a local replica set",
  () => {
    let connection: DatabaseV8, repositories: NativeRepositories;
    let buyer: AuthUser, other: AuthUser;
    const createdAt = new Date("2026-01-01T12:00:00Z");
    beforeAll(async () => {
      const parsed = new ConnectionString(url!);
      if (
        parsed.hosts.length !== 1 ||
        !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) ||
        !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)
      )
        throw new Error(
          "Notification tests require a loopback bidlane_test_native_ database",
        );
      parsed.pathname += "_notifications";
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
      for (const item of await connection.database.listCollections().toArray())
        await connection.database.collection(item.name).deleteMany({});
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
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });
    afterAll(async () => {
      if (connection) {
        await connection.database.dropDatabase();
        await connection.close();
        state.connection = undefined;
      }
    }, 30_000);
    const collection = () => connection.database.collection("Notification");
    const oid = (index: number) =>
      new ObjectId(index.toString(16).padStart(24, "0"));
    const record = (index: number, owner = buyer) => ({
      _id: oid(index),
      userId: new ObjectId(owner.id),
      eventKey: `fixture:${index}`,
      kind: "bid",
      title: "Outbid",
      message: "A new bid",
      href: "/listing/car",
      actionLabel: "Open",
      tone: "warning",
      createdAt,
      readAt: null,
      emailPayload: { secret: "private payload" },
      emailLockToken: "private lease",
      futureSecret: "private metadata",
    });
    const get = (query = "") =>
      sessions.run({ user: { email: buyer.email! } }, () =>
        GET(new Request(`http://localhost/api/notifications${query}`)),
      );
    const mark = (body: unknown) =>
      sessions.run({ user: { email: buyer.email! } }, () =>
        PATCH(
          new Request("http://localhost/api/notifications", {
            method: "PATCH",
            body: JSON.stringify(body),
          }),
        ),
      );
    const raw = (id: string) =>
      collection().findOne({ _id: new ObjectId(id) }, { promoteLongs: false });
    it("paginates equal timestamps without gaps or duplicates and keeps read anchors valid", async () => {
      await collection().insertMany([
        ...Array.from({ length: 103 }, (_, index) => record(index + 1)),
        record(500, other),
      ]);
      const first = await (await get(`?view=unread&userId=${other.id}`)).json();
      expect(first.total).toBe(103);
      expect(first.unreadCount).toBe(103);
      expect(first.items).toHaveLength(50);
      expect(first.nextCursor).toBe(oid(54).toHexString());
      expect(await (await mark({ ids: [first.nextCursor] })).json()).toEqual({
        updated: 1,
      });
      const second = await (
        await get(`?view=unread&cursor=${first.nextCursor}`)
      ).json();
      const third = await loadFeed(buyer.id, {
        cursor: second.nextCursor,
        unreadOnly: true,
      });
      expect(
        [...first.items, ...second.items, ...third.items].map(
          (item) => item.id,
        ),
      ).toEqual(
        Array.from({ length: 103 }, (_, index) =>
          oid(103 - index).toHexString(),
        ),
      );
      expect(third.nextCursor).toBeNull();
      expect(third.unreadCount).toBe(102);
      const publicKeys = [
        "id",
        "kind",
        "title",
        "message",
        "createdAt",
        "readAt",
        "href",
        "actionLabel",
        "tone",
      ].sort();
      for (const item of [...first.items, ...second.items, ...third.items])
        expect(Object.keys(item).sort()).toEqual(publicKeys);
      expect(JSON.stringify(first)).not.toContain("private");
      expect((await get()).headers.get("cache-control")).toBe(
        "private, no-store",
      );
      expect(await (await get("?summary=1")).json()).toEqual({
        userId: buyer.id,
        unreadCount: 102,
      });
      expect((await get(`?cursor=${oid(500)}`)).status).toBe(400);
    });

    it("marks only owned unread IDs, and cutoff reads leave newer arrivals untouched", async () => {
      await collection().insertMany([
        record(1),
        record(2),
        record(3, other),
        { ...record(4), createdAt: new Date(createdAt.getTime() + 1) },
      ]);
      expect(
        await (
          await mark({
            ids: [
              oid(1).toHexString(),
              oid(1).toHexString(),
              oid(3).toHexString(),
            ],
            userId: other.id,
          })
        ).json(),
      ).toEqual({ updated: 1 });
      const firstRead = (await raw(oid(1).toHexString()))!.readAt;
      expect(
        await (await mark({ ids: [oid(1).toHexString()] })).json(),
      ).toEqual({ updated: 0 });
      expect(state.trigger).toHaveBeenCalledTimes(1);
      expect(
        await (
          await mark({ all: true, before: createdAt.toISOString() })
        ).json(),
      ).toEqual({ updated: 1 });
      expect((await raw(oid(1).toHexString()))?.readAt).toEqual(firstRead);
      expect((await raw(oid(3).toHexString()))?.readAt).toBeNull();
      expect((await raw(oid(4).toHexString()))?.readAt).toBeNull();
      for (const [channel, event, payload] of state.trigger.mock.calls)
        expect([channel, event, payload]).toEqual([
          `private-user-${buyer.id}`,
          "notifications-changed",
          {},
        ]);
    });

    it("keeps missing readAt outside unread counts and writes, matching Prisma's explicit-null filter", async () => {
      await collection().insertMany([record(1), record(2)]);
      await collection().updateOne({ _id: oid(2) }, { $unset: { readAt: "" } });
      const feed = await loadFeed(buyer.id);
      expect(feed.total).toBe(2);
      expect(feed.unreadCount).toBe(1);
      expect(feed.items.every((item) => item.readAt === null)).toBe(true);
      expect(await repositories.notifications.unreadCount(buyer.id)).toBe(1);
      expect(
        await (
          await mark({ all: true, before: createdAt.toISOString() })
        ).json(),
      ).toEqual({ updated: 1 });
      expect(await raw(oid(2).toHexString())).not.toHaveProperty("readAt");
    });

    it("does not broadcast a read that failed to persist", async () => {
      await collection().insertOne(record(1));
      await connection.database.command({
        collMod: "Notification",
        validator: { $expr: { $eq: [1, 0] } },
        validationLevel: "strict",
        validationAction: "error",
      });
      try {
        expect((await mark({ ids: [oid(1).toHexString()] })).status).toBe(500);
      } finally {
        await connection.database.command({
          collMod: "Notification",
          validator: {},
        });
      }
      expect((await raw(oid(1).toHexString()))?.readAt).toBeNull();
      expect(state.trigger).not.toHaveBeenCalled();
    });
  },
);
