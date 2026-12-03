import { z } from "@/domain/schemas/zod";
import { vinSchema, vehicleRecordsSchema } from "./vehicle-trust";
import { requiredTextSchema, writeKeyPattern } from "./common";
import { reviewRevisionSchema } from "./listing-review";
import { vehicleField, vehicleDisclosureFields, vehicleSpecificationFields } from "@/domain/listing/vehicle-details";

export const MAX_LISTING_PHOTOS = 20;

export function isCloudinaryImageUrl(value: unknown, listingId?: string): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "res.cloudinary.com" || !url.pathname.includes("/image/upload/")) return false;
    return !listingId || url.pathname.split("/").includes(`listing-${listingId}`);
  } catch {
    return false;
  }
}

function listingNumberSchema(id: "year" | "miles" | "reservePrice") {
  const field = vehicleField(id);
  return z.custom<string | number>((value) => {
    if (typeof value !== "string" && typeof value !== "number") return false;
    // Read the range at parse time: the latest model year moves on.
    return String(value).trim() !== "" && Number.isInteger(Number(value)) && Number(value) >= field.min && Number(value) <= field.max;
  }, { error: `Please enter a valid ${id}.` }).transform(Number);
}

function listingTextSchema(id: "make" | "model" | "location" | "description", message: string) {
  return requiredTextSchema(message).max(vehicleField(id).maxLength);
}

function specificationSchema<const T extends readonly string[]>(field: { label: string; options: T }) {
  const message = `Please select a valid ${field.label.toLowerCase()}.`;
  return z.string({ error: message }).pipe(z.enum(field.options, { error: message }));
}

function disclosureSchema(field: typeof vehicleDisclosureFields[number]) {
  return requiredTextSchema(`Please provide ${field.label.toLowerCase()}.`).refine(
    (value) => value.length <= field.maxLength,
    `${field.label} must be ${field.maxLength} characters or fewer.`,
  );
}

const photosRequired = `Please add between 1 and ${MAX_LISTING_PHOTOS} photos.`;
const uploadedPhotoRequired = "Please use uploaded images for your listing.";

export const listingSchema = z.object({
  vin: vinSchema.optional(),
  vehicleRecords: vehicleRecordsSchema.optional(),
  make: listingTextSchema("make", "Please enter a make."),
  model: listingTextSchema("model", "Please enter a model."),
  location: listingTextSchema("location", "Please enter a location."),
  description: listingTextSchema("description", "Please enter a description."),
  year: listingNumberSchema("year"),
  miles: listingNumberSchema("miles"),
  reservePrice: z.preprocess(
    (value) => value === "" || value == null ? null : value,
    listingNumberSchema("reservePrice").nullable(),
  ),
  transmission: specificationSchema(vehicleSpecificationFields[0]),
  drivetrain: specificationSchema(vehicleSpecificationFields[1]),
  titleStatus: specificationSchema(vehicleSpecificationFields[2]),
  serviceHistory: disclosureSchema(vehicleDisclosureFields[0]),
  modifications: disclosureSchema(vehicleDisclosureFields[1]),
  knownFlaws: disclosureSchema(vehicleDisclosureFields[2]),
  images: z.array(z.custom<string>(isCloudinaryImageUrl, { error: uploadedPhotoRequired }), { error: photosRequired })
    .min(1, photosRequired).max(MAX_LISTING_PHOTOS, photosRequired),
}, { error: "Please provide listing details." });

export type ValidatedListing = z.output<typeof listingSchema>;

/** The key a Correction is retried with, validated like a bid's Idempotency-Key. */
export const correctionKeySchema = z.string({ error: "A valid correction key is required" })
  .regex(writeKeyPattern, "The correction key must contain 16–128 letters, digits, underscores, or hyphens");

/**
 * A seller's Correction request: the full Listing at the revision the seller
 * loaded, and the key a retry of it is sent with. A cover photo outside the
 * corrected gallery falls back to its first photo.
 */
export const listingCorrectionSchema = z.object({
  revision: reviewRevisionSchema,
  correctionKey: correctionKeySchema,
  data: listingSchema,
  coverImage: z.string().optional().catch(undefined),
});
