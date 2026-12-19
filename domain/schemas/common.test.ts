import { describe, expect, it } from "vitest";
import { isListingId, listingIdSchema, safeIntegerSchema } from "./common";

describe("Listing ids", () => {
  it("accepts a case-insensitive MongoDB ObjectId", () => {
    expect(listingIdSchema.parse("ABCDEF0123456789abcdef01")).toBe("ABCDEF0123456789abcdef01");
  });

  it.each([undefined, null, "", "abc", "g".repeat(24), "a".repeat(23)])("rejects an invalid Listing id: %s", (value) => {
    expect(listingIdSchema.safeParse(value).error?.issues[0].message).toBe("Invalid listing ID");
    expect(isListingId(value)).toBe(false);
  });

  it("checks an untrusted value, such as a query parameter, with the same rule", () => {
    expect(isListingId("ABCDEF0123456789abcdef01")).toBe(true);
    expect(isListingId(["abcdef0123456789abcdef01"])).toBe(false);
    expect(isListingId("//other.test")).toBe(false);
  });
});

describe("safe integers", () => {
  it.each([
    [1, 1],
    ["42", 42],
    [2_147_483_647, 2_147_483_647],
  ])("accepts safe positive integers", (value, expected) => {
    expect(safeIntegerSchema("Bid amount").parse(value)).toBe(expected);
  });

  it("allows zero only when explicitly configured", () => {
    expect(safeIntegerSchema("Starting bid", { allowZero: true }).parse(0)).toBe(0);
    expect(safeIntegerSchema("Bid amount").safeParse(0).error?.issues[0].message).toBe("Bid amount must be an integer between 1 and 2147483647");
  });

  it.each(["", "   ", 1.5, "1.5", -1, NaN, Infinity, 2_147_483_648])("rejects an unsafe integer: %s", (value) => {
    expect(safeIntegerSchema("Amount").safeParse(value).success).toBe(false);
  });
});
