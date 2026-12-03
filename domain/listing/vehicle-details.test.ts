import { afterEach, describe, expect, it, vi } from "vitest";
import { vehicleFields } from "./vehicle-details";
import { listingSchema } from "@/domain/schemas/listing";
import { draftDetailsSchema } from "@/domain/schemas/listing-draft";

const listing = {
  make: "Porsche", model: "911", year: "2020", miles: "0", reservePrice: "", vin: "",
  location: "Miami", description: "Maintained regularly",
  transmission: "Manual", drivetrain: "Rear-wheel drive", titleStatus: "Clean",
  serviceHistory: "Records available", modifications: "None known", knownFlaws: "None known",
  images: ["https://res.cloudinary.com/demo/image/upload/car.jpg"],
};
const strict = (id: string, value: string) => listingSchema.safeParse({ ...listing, [id]: value }).success;
const lenient = (id: string, value: string) => draftDetailsSchema.safeParse({ [id]: value }).success;

afterEach(() => vi.useRealTimers());

describe("authored vehicle fields", () => {
  it("describes every seller-entered field the Listing and Draft schemas accept", () => {
    const ids = vehicleFields.map(({ id }) => id).sort();
    expect(ids).toEqual([
      "description", "drivetrain", "knownFlaws", "make", "miles", "model", "modifications",
      "reservePrice", "serviceHistory", "titleStatus", "transmission", "vin", "year", "location",
    ].sort());
    expect(Object.keys(draftDetailsSchema.shape).sort()).toEqual(ids);
    expect(Object.keys(listingSchema.shape).filter((key) => key !== "images" && key !== "vehicleRecords").sort()).toEqual(ids);
  });

  it("gives every field a label, a group and a positive length limit", () => {
    for (const field of vehicleFields) {
      expect(field.label, field.id).not.toBe("");
      expect(field.group, field.id).toBeTruthy();
      expect(field.maxLength, field.id).toBeGreaterThan(0);
    }
  });

  it.each(vehicleFields.map((field) => [field.id, field] as const))("the Draft schema stores %s up to its length limit", (id, field) => {
    expect(lenient(id, "x".repeat(field.maxLength))).toBe(true);
    expect(lenient(id, "x".repeat(field.maxLength + 1))).toBe(false);
  });

  it.each(vehicleFields.filter((field) => field.input === "text" || field.input === "textarea").map((field) => [field.id, field] as const))(
    "the Listing schema accepts %s at the same length limit as the Draft schema",
    (id, field) => {
      const valid = id === "vin" ? "A" : "x";
      expect(strict(id, valid.repeat(field.maxLength))).toBe(true);
      expect(strict(id, valid.repeat(field.maxLength + 1))).toBe(false);
    },
  );

  it.each(vehicleFields.flatMap((field) => field.input === "number" ? [[field.id, field] as const] : []))(
    "the Listing schema keeps %s within its numeric range, which the Draft schema can store",
    (id, field) => {
      expect(strict(id, String(field.min))).toBe(true);
      expect(strict(id, String(field.max))).toBe(true);
      expect(strict(id, String(field.min - 1))).toBe(false);
      expect(strict(id, String(field.max + 1))).toBe(false);
      expect(String(field.max).length).toBeLessThanOrEqual(field.maxLength);
      expect(lenient(id, String(field.max))).toBe(true);
    },
  );

  it("evaluates the latest model year when it is read", () => {
    vi.useFakeTimers({ now: new Date("2031-06-01T00:00:00Z") });
    const year = vehicleFields.find(({ id }) => id === "year");
    expect(year?.input === "number" && year.max).toBe(2032);
    expect(strict("year", "2032")).toBe(true);
    expect(strict("year", "2033")).toBe(false);
  });

  it.each(vehicleFields.flatMap((field) => field.input === "select" ? [[field.id, field] as const] : []))(
    "the Listing schema takes only the %s options, each of which the Draft schema can store",
    (id, field) => {
      for (const option of field.options) {
        expect(strict(id, option)).toBe(true);
        expect(option.length).toBeLessThanOrEqual(field.maxLength);
      }
      expect(strict(id, "Something else")).toBe(false);
    },
  );
});
