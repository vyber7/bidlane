import { z } from "@/domain/schemas/zod";
import { reviewRevisionSchema } from "@/domain/schemas/listing-review";
import { isCloudinaryImageUrl, listingSchema, MAX_LISTING_PHOTOS } from "@/domain/schemas/listing";
import { vehicleRecordsSchema, vinSchema } from "@/domain/schemas/vehicle-trust";
import { ApiRequestError, parseApiInput } from "@/server/platform/api-request";
import type { AuthoredListing } from "@/prisma/native/listing-authoring";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { listingCapabilities } from "@/domain/listing/listing-capabilities";
import { assertListingAssets, assertOwnedAssets, recordUrls } from "@/server/uploads/uploaded-assets";

/** The Listing to correct and the user asking to correct it. */
export type CorrectionTarget = { listingId: string; sellerId: string };

/** One seller change to a submitted Listing. Input is untrusted; each kind validates its own. */
export type Correction =
  | { kind: "details"; revision: unknown; data: unknown; coverImage?: unknown }
  | { kind: "records"; vin: unknown; vehicleRecords: unknown }
  | { kind: "coverPhoto"; url: unknown }
  | { kind: "galleryPhoto"; url: unknown };


export const correctionRefusals = {
  missing: "Listing not found.",
  forbidden: "Only the seller can edit this listing.",
  closed: "Listings cannot be edited after bidding opens.",
  stale: "This listing changed. Reload before editing again.",
};
const refusals = correctionRefusals;

const recordsSchema = z.object({ vin: vinSchema, vehicleRecords: vehicleRecordsSchema });

function assertPhotoUrl(url: unknown): asserts url is string {
  if (!isCloudinaryImageUrl(url)) throw new ApiRequestError(400, "Invalid listing image URL");
}

function assertPhotoCapacity(images: readonly string[]) {
  if (images.length >= MAX_LISTING_PHOTOS) {
    throw new ApiRequestError(409, "This listing already has the maximum number of images");
  }
}

/**
 * Validates one Correction against the loaded Listing and returns the fields it
 * changes, or null when the Listing already has them.
 */
async function changesFor(correction: Correction, listing: AuthoredListing, { listingId, sellerId }: CorrectionTarget) {
  switch (correction.kind) {
    case "details": {
      if (parseApiInput(reviewRevisionSchema, correction.revision) !== listing.reviewRevision) {
        throw new ApiRequestError(409, refusals.stale);
      }
      const data = parseApiInput(listingSchema, correction.data);
      await assertListingAssets(sellerId, data, { images: listing.images, vehicleRecords: listing.vehicleRecords, listingId });
      const coverImage = typeof correction.coverImage === "string" && data.images.includes(correction.coverImage)
        ? correction.coverImage
        : data.images[0];
      return { ...data, vin: data.vin || null, coverImage };
    }
    case "records": {
      const { vin, vehicleRecords } = parseApiInput(recordsSchema, { vin: correction.vin, vehicleRecords: correction.vehicleRecords });
      await assertOwnedAssets({
        userId: sellerId,
        kind: "RECORD",
        urls: recordUrls(vehicleRecords),
        existingUrls: recordUrls(listing.vehicleRecords),
        listingId,
      });
      return { vin: vin || null, vehicleRecords };
    }
    case "coverPhoto": {
      const { url } = correction;
      assertPhotoUrl(url);
      const { images, coverImage } = listing;
      await assertOwnedAssets({
        userId: sellerId,
        kind: "PHOTO",
        urls: [url],
        existingUrls: coverImage ? [...images, coverImage] : images,
        listingId,
      });
      if (images.includes(url)) return { coverImage: url };
      assertPhotoCapacity(images);
      return { coverImage: url, images: [...images, url] };
    }
    case "galleryPhoto": {
      const { url } = correction;
      assertPhotoUrl(url);
      const { images } = listing;
      if (images.includes(url)) return null;
      assertPhotoCapacity(images);
      await assertOwnedAssets({ userId: sellerId, kind: "PHOTO", urls: [url], listingId });
      return { images: [...images, url] };
    }
  }
}

export type CorrectionResult = Awaited<ReturnType<typeof correctListing>>;

/**
 * Applies one Correction and returns the Listing to Awaiting review in the same
 * guarded save. Refused unless the user is the seller, bidding has not opened
 * and the Listing is unchanged since it was loaded.
 */
export async function correctListing(target: CorrectionTarget, correction: Correction) {
  const { listingId, sellerId } = target;
  const repository = getNativeRepositories().listingAuthoring;
  const listing = await repository.find(listingId);
  if (!listing) throw new ApiRequestError(404, refusals.missing);
  const { correct } = listingCapabilities(listing, { id: sellerId }, Date.now());
  if (!correct.allowed) {
    throw correct.reason === "not-seller"
      ? new ApiRequestError(403, refusals.forbidden)
      : new ApiRequestError(409, refusals.closed);
  }

  const changes = await changesFor(correction, listing, target);
  const revision = listing.reviewRevision;
  if (!changes) return { changed: false, reviewStatus: listing.reviewStatus, reviewRevision: revision };

  const awaitingReview = { reviewStatus: "PENDING" as const, reviewNote: null, reviewRevision: revision + 1 };
  const saved = await repository.saveCorrection(listingId, sellerId, revision, { ...changes, ...awaitingReview }, new Date());
  if (saved.count !== 1) throw new ApiRequestError(409, refusals.stale);
  return { changed: true, reviewStatus: awaitingReview.reviewStatus, reviewRevision: awaitingReview.reviewRevision };
}
