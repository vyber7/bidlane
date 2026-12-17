import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Long, ObjectId } from "mongodb";
import { createDatabaseV8, type DatabaseV8 } from "./client";
import { createNativeRepositories } from "../native/repositories";
import { ensureNativeIndexes } from "../native/indexes.mjs";
import {
  auditDatabase,
  manageDatabase,
  nativeCollections,
  runPrisma,
} from "../../scripts/prisma-management.mjs";
import {
  fingerprint,
  rehearsalUrl,
  seedRehearsal,
} from "../../scripts/prisma-rehearsal.mjs";
import { listingSchema } from "@/domain/schemas/listing";
import contract from "./contract.json" with { type: "json" };

const suppliedUrl = process.env.MIGRATION_TEST_DATABASE_URL;
describe.skipIf(!suppliedUrl)(
  "guarded v8 database-management rehearsal",
  () => {
    let connection: DatabaseV8, url: string;
    beforeAll(async () => {
      url = rehearsalUrl(suppliedUrl!);
      connection = createDatabaseV8(url);
      await connection.mongoClient.connect();
      expect(await connection.database.listCollections().toArray()).toEqual([]);
    }, 30_000);
    beforeEach(async () => {
      await connection.database.dropDatabase();
      await seedRehearsal(connection.database);
    }, 30_000);
    afterAll(async () => {
      if (connection) {
        await connection.database.dropDatabase();
        await connection.close();
      }
    }, 30_000);

    it("audits representative data and plans no native collection/index drops", async () => {
      const before = await fingerprint(connection.database, [
        ...nativeCollections,
        "OperationalNotes",
      ]);
      const report = await manageDatabase("plan", connection.database, url);
      expect(report.ready).toBe(true);
      expect(report.blockedOperations).toEqual([]);
      expect(report.applied).toBe(false);
      expect(report.operations).toHaveLength(10);
      expect(
        report.operations.every((operation: { id: string }) =>
          operation.id.startsWith("validator."),
        ),
      ).toBe(true);
      expect(
        await fingerprint(connection.database, [
          ...nativeCollections,
          "OperationalNotes",
        ]),
      ).toEqual(before);
    }, 60_000);

    it("bootstraps a fresh database after the additive native-index initialization", async () => {
      await connection.database.dropDatabase();
      await ensureNativeIndexes(connection.database);
      const report = await manageDatabase("apply", connection.database, url);
      expect(report.applied).toBe(true);
      expect(report.blockedOperations).toEqual([]);
      expect((await auditDatabase(connection.database)).ready).toBe(true);
    }, 60_000);

    it("refuses adoption before DDL when the connection reports no validator permission", async () => {
      const names = (await connection.database.listCollections().toArray()).map(
        (entry) => entry.name,
      );
      const before = await fingerprint(connection.database, names);
      const status = vi
        .spyOn(connection.database, "command")
        .mockResolvedValueOnce({
          ok: 1,
          authInfo: {
            authenticatedUsers: [{ user: "fixture", db: "admin" }],
            authenticatedUserPrivileges: [
              {
                resource: {
                  db: connection.database.databaseName,
                  collection: "",
                },
                actions: ["find", "insert", "update", "createCollection"],
              },
            ],
          },
        });
      try {
        const report = await manageDatabase("apply", connection.database, url);
        expect(report).toMatchObject({
          ready: false,
          applied: false,
          permissions: { checked: true },
        });
        expect(report.permissions.missing).toHaveLength(10);
        expect(report.permissions.missing).toContainEqual({
          collection: "User",
          action: "collMod",
        });
        expect(await fingerprint(connection.database, names)).toEqual(before);
        const info = await connection.database
          .listCollections({ name: "User" })
          .next();
        expect(
          info && "options" in info ? info.options?.validator : undefined,
        ).toBeUndefined();
      } finally {
        status.mockRestore();
      }
    }, 60_000);

    it.each(["missing", "null", "type", "extra"])(
      "blocks strict validator adoption for %s legacy incompatibility without changing data/schema",
      async (kind) => {
        const users = connection.database.collection("User");
        if (kind === "missing")
          await users.updateMany({}, { $unset: { watchListIds: "" } });
        if (kind === "null")
          await users.updateMany({}, { $set: { outbidEmailsEnabled: null } });
        if (kind === "type")
          await users.updateMany(
            {},
            { $set: { highestBidsIds: ["not-an-object-id"] } },
          );
        if (kind === "extra")
          await users.updateMany(
            {},
            { $set: { legacyPrivateField: "DO_NOT_DISCLOSE" } },
          );
        const before = await fingerprint(connection.database, ["User"]);
        const report = await manageDatabase("apply", connection.database, url);
        expect(report.ready).toBe(false);
        expect(report.applied).toBe(false);
        expect(
          report.audit.collections.find(
            (entry: { collection: string }) => entry.collection === "User",
          )?.invalidDocuments,
        ).toBe(1);
        expect(JSON.stringify(report)).not.toContain("DO_NOT_DISCLOSE");
        expect(await fingerprint(connection.database, ["User"])).toEqual(
          before,
        );
        const info = await connection.database
          .listCollections({ name: "User" })
          .next();
        expect(
          info && "options" in info ? info.options?.validator : undefined,
        ).toBeUndefined();
      },
      60_000,
    );

    it("blocks plans that would remove an existing managed-collection index", async () => {
      await connection.database
        .collection("Listing")
        .createIndex({ make: 1 }, { name: "Unreviewed_legacy_index" });
      const report = await manageDatabase("apply", connection.database, url);
      expect(report.ready).toBe(false);
      expect(report.applied).toBe(false);
      expect(report.blockedOperations).toContainEqual(
        expect.objectContaining({
          id: "index.Listing.drop(Unreviewed_legacy_index)",
        }),
      );
      expect(
        (await connection.database.collection("Listing").indexes()).some(
          (index) => index.name === "Unreviewed_legacy_index",
        ),
      ).toBe(true);
    }, 60_000);

    describe("an existing validator", () => {
      const contractValidator = (name: string) => {
        const entries = (contract as { storage: { namespaces: { __unbound__: { entries: { collection: Record<string, { validator: { jsonSchema: { properties: Record<string, unknown> } & Record<string, unknown>; validationLevel: string; validationAction: string } }> } } } } }).storage.namespaces.__unbound__.entries.collection;
        return structuredClone(entries[name].validator);
      };
      const liveValidator = async (name: string) => {
        const [info] = await connection.database.listCollections({ name }).toArray();
        return info && "options" in info ? info.options?.validator : undefined;
      };
      const installValidator = async (name: string, jsonSchema: Record<string, unknown>) => {
        await connection.database.command({ collMod: name, validator: { $jsonSchema: jsonSchema }, validationLevel: "strict", validationAction: "error" });
      };

      it("allows a relisting source without rewriting older Drafts", async () => {
        expect((await manageDatabase("apply", connection.database, url)).applied).toBe(true);
        const previous = contractValidator("ListingDraft");
        delete previous.jsonSchema.properties.relistedFromId;
        await installValidator("ListingDraft", previous.jsonSchema);
        const before = await fingerprint(connection.database, ["ListingDraft"]);
        expect((await manageDatabase("apply", connection.database, url)).applied).toBe(true);
        expect(await liveValidator("ListingDraft")).toEqual({ $jsonSchema: contractValidator("ListingDraft").jsonSchema });
        expect(await fingerprint(connection.database, ["ListingDraft"])).toEqual(before);
      }, 120_000);

      it("allows report resolutions without rewriting existing notifications", async () => {
        const notification = contractValidator("Notification");
        notification.jsonSchema.properties.kind = { bsonType: "string", enum: ["bid", "auction", "comment", "review", "result", "start", "completion", "search"] };
        await installValidator("Notification", notification.jsonSchema);
        const before = await fingerprint(connection.database, ["Notification"]);
        expect((await manageDatabase("apply", connection.database, url)).applied).toBe(true);
        expect(await liveValidator("Notification")).toEqual({ $jsonSchema: contractValidator("Notification").jsonSchema });
        expect(await fingerprint(connection.database, ["Notification"])).toEqual(before);
      }, 120_000);

      it("adopts saved searches without rewriting accounts or notifications", async () => {
        const names = ["User", "Notification"];
        await connection.database.collection("User").updateMany({}, { $unset: { savedSearches: "", savedSearchEmailsEnabled: "" } });
        const user = contractValidator("User");
        delete user.jsonSchema.properties.savedSearches;
        delete user.jsonSchema.properties.savedSearchEmailsEnabled;
        await installValidator("User", user.jsonSchema);
        const notification = contractValidator("Notification");
        notification.jsonSchema.properties.kind = { bsonType: "string", enum: ["bid", "auction", "comment", "review", "result", "start", "completion"] };
        await installValidator("Notification", notification.jsonSchema);
        const before = await fingerprint(connection.database, names);
        expect((await manageDatabase("apply", connection.database, url)).applied).toBe(true);
        expect(await fingerprint(connection.database, names)).toEqual(before);
        for (const name of names) expect(await liveValidator(name)).toEqual({ $jsonSchema: contractValidator(name).jsonSchema });
      }, 120_000);

      it("adopts Finalization timestamps without rewriting old Listings", async () => {
        await connection.database.collection("Listing").updateMany({}, { $unset: { finalizedAt: "" } });
        expect((await manageDatabase("apply", connection.database, url)).applied).toBe(true);
        const listing = contractValidator("Listing");
        delete listing.jsonSchema.properties.finalizedAt;
        await installValidator("Listing", listing.jsonSchema);
        const before = await fingerprint(connection.database, ["Listing"]);
        expect((await manageDatabase("apply", connection.database, url)).applied).toBe(true);
        expect(await liveValidator("Listing")).toEqual({ $jsonSchema: contractValidator("Listing").jsonSchema });
        expect(await fingerprint(connection.database, ["Listing"])).toEqual(before);
      }, 120_000);

      it("adopts completion reminders without backfilling historical sales or notifications", async () => {
        const names = ["Listing", "Notification", "User"];
        await connection.database.collection("Listing").updateMany({}, { $unset: { completionReminderDueAt: "", completionReminderClaimedFor: "" } });
        await connection.database.collection("User").updateMany({}, { $unset: { completionEmailsEnabled: "" } });
        expect((await manageDatabase("apply", connection.database, url)).applied).toBe(true);
        const listing = contractValidator("Listing");
        delete listing.jsonSchema.properties.completionReminderDueAt;
        delete listing.jsonSchema.properties.completionReminderClaimedFor;
        const user = contractValidator("User");
        delete user.jsonSchema.properties.completionEmailsEnabled;
        await installValidator("User", user.jsonSchema);
        const notification = contractValidator("Notification");
        notification.jsonSchema.properties.kind = { bsonType: "string", enum: ["bid", "auction", "comment", "review", "result", "start"] };
        await installValidator("Listing", listing.jsonSchema);
        await installValidator("Notification", notification.jsonSchema);
        const before = await fingerprint(connection.database, names);
        expect((await manageDatabase("apply", connection.database, url)).applied).toBe(true);
        for (const name of names) {
          expect(await liveValidator(name)).toEqual({ $jsonSchema: contractValidator(name).jsonSchema });
        }
        expect(await fingerprint(connection.database, names)).toEqual(before);
      }, 120_000);

      it("adds scheduled starts to the Result contract without changing application data", async () => {
        const collections = ["Listing", "User", "Notification"];
        await connection.database.collection("User").updateMany({}, { $unset: { auctionStartEmailsEnabled: "" } });
        await connection.database.collection("Listing").updateMany({}, { $unset: { scheduleId: "", startingSoonReminderAt: "" } });
        expect((await manageDatabase("apply", connection.database, url)).applied).toBe(true);
        const listing = contractValidator("Listing");
        delete listing.jsonSchema.properties.scheduleId;
        delete listing.jsonSchema.properties.startingSoonReminderAt;
        const user = contractValidator("User");
        delete user.jsonSchema.properties.auctionStartEmailsEnabled;
        const notification = contractValidator("Notification");
        notification.jsonSchema.properties.kind = { bsonType: "string", enum: ["bid", "auction", "comment", "review", "result"] };
        await installValidator("Listing", listing.jsonSchema);
        await installValidator("User", user.jsonSchema);
        await installValidator("Notification", notification.jsonSchema);
        const before = await fingerprint(connection.database, collections);
        const report = await manageDatabase("apply", connection.database, url);
        expect(report.blockedOperations).toEqual([]);
        expect(report.applied).toBe(true);
        for (const name of collections) {
          expect(await liveValidator(name)).toEqual({ $jsonSchema: contractValidator(name).jsonSchema });
        }
        expect(await fingerprint(connection.database, collections)).toEqual(before);
      }, 120_000);

      it.each([false, true])("adopts Result emails without rewriting users or notifications (Review installed: %s)", async (hasReview) => {
        await connection.database.collection("User").updateMany({}, { $unset: { auctionResultEmailsEnabled: "", reviewEmailsEnabled: "" } });
        expect((await manageDatabase("apply", connection.database, url)).applied).toBe(true);
        const user = contractValidator("User");
        delete user.jsonSchema.properties.auctionResultEmailsEnabled;
        if (!hasReview) delete user.jsonSchema.properties.reviewEmailsEnabled;
        const notification = contractValidator("Notification");
        const kinds = ["bid", "auction", "comment"];
        if (hasReview) kinds.push("review");
        notification.jsonSchema.properties.kind = { bsonType: "string", enum: kinds };
        await installValidator("User", user.jsonSchema);
        await installValidator("Notification", notification.jsonSchema);
        const before = await fingerprint(connection.database, ["User", "Notification"]);
        const report = await manageDatabase("apply", connection.database, url);
        expect(report.blockedOperations).toEqual([]);
        expect(report.applied).toBe(true);
        for (const name of ["User", "Notification"]) {
          expect(await liveValidator(name)).toEqual({ $jsonSchema: contractValidator(name).jsonSchema });
        }
        expect(await fingerprint(connection.database, ["User", "Notification"])).toEqual(before);
      }, 120_000);

      it("is widened when the contract only adds optional properties", async () => {
        expect((await manageDatabase("apply", connection.database, url)).applied).toBe(true);
        const older = contractValidator("Comment");
        delete older.jsonSchema.properties.image;
        await installValidator("Comment", older.jsonSchema);

        const plan = await manageDatabase("plan", connection.database, url);
        expect(plan.operations.map((operation: { id: string }) => operation.id)).toEqual(["validator.Comment.update"]);
        expect(plan.blockedOperations).toEqual([]);
        expect(plan.ready).toBe(true);

        const report = await manageDatabase("apply", connection.database, url);
        expect(report.applied).toBe(true);
        expect(await liveValidator("Comment")).toEqual({ $jsonSchema: contractValidator("Comment").jsonSchema });
        expect((await manageDatabase("plan", connection.database, url)).operations).toEqual([]);
      }, 120_000);

      it("is not narrowed: an update that removes a property is blocked before DDL", async () => {
        expect((await manageDatabase("apply", connection.database, url)).applied).toBe(true);
        const wider = contractValidator("Comment");
        wider.jsonSchema.properties.legacyNote = { bsonType: "string" };
        await installValidator("Comment", wider.jsonSchema);

        const report = await manageDatabase("apply", connection.database, url);
        expect(report.applied).toBe(false);
        expect(report.blockedOperations).toContainEqual({ id: "validator.Comment.update", operationClass: "widening" });
        expect(await liveValidator("Comment")).toEqual({ $jsonSchema: wider.jsonSchema });
      }, 120_000);
    });

    it("updates, signs and verifies without modifying documents or native indexes, then accepts application writes", async () => {
      const names = (await connection.database.listCollections().toArray()).map(
        (entry) => entry.name,
      );
      const before = await fingerprint(connection.database, names);
      const report = await manageDatabase("apply", connection.database, url);
      expect(report.applied).toBe(true);
      expect(await fingerprint(connection.database, names)).toEqual(before);
      const repeated = await manageDatabase("apply", connection.database, url);
      expect(repeated.operations).toEqual([]);
      expect(repeated.applied).toBe(true);
      await expect(
        connection.database
          .collection("User")
          .insertOne({ _id: new ObjectId() }),
      ).rejects.toMatchObject({ code: 121 });
      const repositories = createNativeRepositories(connection.database);
      const owner = await repositories.users.create({
        email: "new-owner@example.test",
        name: "Owner",
        emailVerified: null,
      });
      const image = "https://res.cloudinary.com/demo/image/upload/fixture.jpg";
      const listing = await repositories.listingAuthoring.create(
        owner.id,
        listingSchema.parse({
          year: 2020,
          make: "Porsche",
          model: "911",
          miles: 100,
          location: "Miami",
          description: "Fixture",
          reservePrice: null,
          transmission: "Manual",
          drivetrain: "Rear-wheel drive",
          titleStatus: "Clean",
          serviceHistory: "Known",
          modifications: "None",
          knownFlaws: "None",
          images: [image],
        }),
        new Date(),
      );
      await connection.withTransaction(async (database, session) => {
        const tx = createNativeRepositories(database, session),
          now = new Date();
        await tx.listingAuthoring.setReview(
          listing.id,
          { revision: 0, decision: "APPROVED", reason: "" },
          now,
        );
        const current = (await tx.auctions.find(listing.id))!;
        expect(
          (
            await tx.auctions.start(current, {
              auctionStartsAt: now,
              auctionEndsAt: new Date(now.getTime() + 3600_000),
              startingBid: 1000,
              bidIncrement: 100,
            })
          ).count,
        ).toBe(1);
        const comment = await tx.comments.create(
          { listingId: listing.id, userId: owner.id, body: "Fixture" },
          now,
        );
        await tx.engagement.touchComment(listing.id, now);
        await tx.notifications.insertOnce({
          userId: owner.id,
          eventKey: `comment:${comment.id}`,
          kind: "comment",
          title: "Fixture",
          message: "Fixture",
          href: `/listing/${listing.id}`,
          actionLabel: "Open",
          tone: "neutral",
          createdAt: now,
        });
      });
      await repositories.quotas.abuse.consume("new:string-id", new Date());
      expect(
        (
          await connection.database
            .collection<{ _id: string; count: number }>("AbuseQuota")
            .findOne({ _id: "new:string-id" })
        )?.count,
      ).toEqual(1);
      expect((await auditDatabase(connection.database)).ready).toBe(true);
      await runPrisma(["db", "verify"], url);
      expect(
        (
          await connection.database
            .collection("Listing")
            .findOne({ _id: new ObjectId(listing.id) }, { promoteLongs: false })
        )?.year,
      ).toEqual(Long.fromNumber(2020));
    }, 60_000);
  },
);
