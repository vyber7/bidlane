import { describe, expect, it } from "vitest";
import contract from "../prisma/v8/contract.json" with { type: "json" };
import { checkManagementPermissions, checkPlan, isOptionalPropertyWidening } from "./prisma-management.mjs";

describe("reviewed database-management operations", () => {
  it("allows additive validators/collections on explicitly managed models", () => {
    expect(checkPlan({ operations: [{ id: "validator.Listing.add", operationClass: "widening" }, { id: "collection.Bid.create", operationClass: "additive" }] })).toEqual([]);
  });
  it.each(["collection.UploadedAsset.drop", "index.PasswordReset.drop(PasswordReset_tokenHash_key)", "validator.Listing.change", "validator.UploadedAsset.add", "collection.Unknown.create", "collection.Listing.drop", "future.operation"])("refuses unreviewed operation %s", (id) => {
    expect(checkPlan({ operations: [{ id, operationClass: "widening" }] })).toHaveLength(1);
  });
  it("fails closed without an operation inventory", () => { expect(() => checkPlan({})).toThrow("Missing migration operations"); });
  it("refuses a changed risk classification for an otherwise recognized operation", () => {
    expect(checkPlan({ operations: [{ id: "validator.User.add", operationClass: "destructive" }] })).toHaveLength(1);
  });
});

describe("updates to an existing validator", () => {
  type Validator = { jsonSchema: { properties: Record<string, unknown>; required: string[] } & Record<string, unknown>; validationLevel: string; validationAction: string };
  const contractComment = contract.storage.namespaces.__unbound__.entries.collection.Comment.validator as unknown as Validator;
  const clone = (validator: Validator): Validator => structuredClone(validator);
  /** An optional Comment property the contract declares. */
  const optional = "image", existing = "createdAt";
  /** The Comment validator a database held before that property existed. */
  const withoutOptional = () => {
    const validator = clone(contractComment);
    delete validator.jsonSchema.properties[optional];
    return validator;
  };
  const update = [{ id: "validator.Comment.update", operationClass: "widening" }];

  it("allows only the reviewed additions to Notification.kind with everything else unchanged", () => {
    const { jsonSchema, validationAction, validationLevel } = contract.storage.namespaces.__unbound__.entries.collection.Notification.validator;
    const previous = { jsonSchema: structuredClone(jsonSchema), validationAction, validationLevel };
    const plan = { operations: [{ id: "validator.Notification.update", operationClass: "widening" }] };
    const check = () => checkPlan(plan, { Notification: previous });
    expect(check()).toHaveLength(1);
    previous.jsonSchema.properties.kind.enum = ["bid", "auction", "comment"];
    expect(check()).toEqual([]);
    previous.jsonSchema.properties.kind.enum.push("review");
    expect(check()).toEqual([]);
    previous.jsonSchema.properties.kind.enum.push("result");
    expect(check()).toEqual([]);
    previous.jsonSchema.properties.kind.enum.push("start");
    expect(check()).toEqual([]);
    previous.jsonSchema.properties.kind.enum.push("completion", "search");
    expect(check()).toEqual([]);
    previous.jsonSchema.properties.kind.enum.push("unknown");
    expect(check()).toHaveLength(1);
    previous.jsonSchema.properties.kind.enum.pop();
    previous.validationLevel = "moderate";
    expect(check()).toHaveLength(1);
  });

  it("starts from a contract where the fixture properties are as assumed", () => {
    expect(contractComment.jsonSchema.properties).toHaveProperty(optional);
    expect(contractComment.jsonSchema.required).not.toContain(optional);
    expect(contractComment.jsonSchema.properties).toHaveProperty(existing);
  });
  it("allows an update that only adds optional properties", () => {
    expect(isOptionalPropertyWidening(withoutOptional(), contractComment)).toBe(true);
    expect(checkPlan({ operations: update }, { Comment: withoutOptional() })).toEqual([]);
  });
  it("judges the update against the live validator, ignoring key order", () => {
    const live = withoutOptional();
    live.jsonSchema = Object.fromEntries(Object.entries(live.jsonSchema).reverse()) as Validator["jsonSchema"];
    expect(checkPlan({ operations: update }, { Comment: live })).toEqual([]);
  });
  it("refuses an update when the live validator is unknown", () => {
    expect(checkPlan({ operations: update }, {})).toHaveLength(1);
    expect(checkPlan({ operations: update })).toHaveLength(1);
  });
  it("refuses an update to a validator that is already current", () => {
    expect(checkPlan({ operations: update }, { Comment: clone(contractComment) })).toHaveLength(1);
  });
  it("refuses an update whose new property is required", () => {
    const next = clone(contractComment);
    next.jsonSchema.required = [...next.jsonSchema.required, optional];
    expect(isOptionalPropertyWidening(withoutOptional(), next)).toBe(false);
  });
  it("refuses an update that newly requires an existing property", () => {
    const current = clone(contractComment);
    const next = clone(contractComment);
    next.jsonSchema.properties.fixtureNote = { bsonType: "string" };
    next.jsonSchema.required = [...next.jsonSchema.required, optional];
    expect(isOptionalPropertyWidening(current, next)).toBe(false);
  });
  it("refuses an update that changes or removes an existing property", () => {
    const changed = clone(contractComment);
    changed.jsonSchema.properties[existing] = { bsonType: "string" };
    expect(isOptionalPropertyWidening(withoutOptional(), changed)).toBe(false);
    const removed = clone(contractComment);
    delete removed.jsonSchema.properties[existing];
    expect(isOptionalPropertyWidening(withoutOptional(), removed)).toBe(false);
  });
  it("refuses an update that changes another schema keyword", () => {
    const next = clone(contractComment);
    next.jsonSchema.additionalProperties = true;
    expect(isOptionalPropertyWidening(withoutOptional(), next)).toBe(false);
  });
  it("refuses an update that changes enforcement", () => {
    expect(isOptionalPropertyWidening(withoutOptional(), { ...clone(contractComment), validationAction: "warn" })).toBe(false);
    expect(isOptionalPropertyWidening(withoutOptional(), { ...clone(contractComment), validationLevel: "moderate" })).toBe(false);
  });
  it("refuses an update classified as anything but widening", () => {
    expect(checkPlan({ operations: [{ id: "validator.Comment.update", operationClass: "destructive" }] }, { Comment: withoutOptional() })).toHaveLength(1);
  });
  it("refuses an update on a native or undeclared collection", () => {
    expect(checkPlan({ operations: [{ id: "validator.UploadedAsset.update", operationClass: "widening" }] }, { UploadedAsset: withoutOptional() })).toHaveLength(1);
    expect(checkPlan({ operations: [{ id: "validator.toString.update", operationClass: "widening" }] }, { toString: withoutOptional() })).toHaveLength(1);
  });
});

describe("planned management permissions", () => {
  const operations = [{ id: "validator.User.add" }, { id: "collection.Bid.create" }];
  const check = (privileges: { resource: Record<string, unknown>; actions: string[] }[]) => checkManagementPermissions({ authenticatedUsers: [{ user: "fixture", db: "admin" }], authenticatedUserPrivileges: privileges }, "fixture_dev", operations);

  it("identifies read/write credentials that cannot install validators without returning identities", () => {
    const report = check([{ resource: { db: "", collection: "" }, actions: ["find", "insert", "update", "createCollection"] }]);
    expect(report).toEqual({ checked: true, missing: [{ collection: "User", action: "collMod" }] });
    expect(JSON.stringify(report)).not.toContain("fixture");
  });
  it("accepts narrowly scoped privileges for the actual planned collections", () => {
    expect(check([{ resource: { db: "fixture_dev", collection: "User" }, actions: ["collMod"] }, { resource: { db: "fixture_dev", collection: "Bid" }, actions: ["createCollection"] }])).toEqual({ checked: true, missing: [] });
  });
  it.each([
    { db: "fixture_dev", collection: "" },
    { db: "", collection: "" },
    { anyResource: true },
  ])("recognizes broader matching resource grants %o", (resource) => {
    expect(check([{ resource, actions: ["collMod", "createCollection"] }]).missing).toEqual([]);
  });
  it.each([
    { db: "another_database", collection: "" },
    { db: "fixture_dev", collection: "AnotherCollection" },
    { cluster: true },
  ])("does not confuse unrelated grants with access to the managed collections %o", (resource) => {
    expect(check([{ resource, actions: ["collMod", "createCollection"] }]).missing).toHaveLength(2);
  });
  it("recognizes anyAction only on a matching resource", () => {
    expect(check([{ resource: { db: "fixture_dev", collection: "" }, actions: ["anyAction"] }]).missing).toEqual([]);
  });
  it("marks absent or unauthenticated inventories unchecked instead of claiming denied access", () => {
    expect(checkManagementPermissions(undefined, "fixture_dev", operations)).toEqual({ checked: false, missing: [] });
    expect(checkManagementPermissions({ authenticatedUsers: [] }, "fixture_dev", operations)).toEqual({ checked: false, missing: [] });
  });
});
