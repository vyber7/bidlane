import type { z } from "@/domain/schemas/zod";
import type { listingCorrectionSchema } from "@/domain/schemas/listing";
import type { ReviewStatus } from "@/domain/listing/listing-codec";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { listingCapabilities } from "@/domain/listing/listing-capabilities";
import { type AssetRejection, checkListingAssets } from "@/server/uploads/uploaded-assets";

/** The Listing to correct and the user asking to correct it. */
export type CorrectionTarget = { listingId: string; sellerId: string };

/**
 * A seller's Correction: the Listing's full authored details, including its
 * photos and vehicle records, saved at the revision the seller loaded.
 */
export type Correction = z.output<typeof listingCorrectionSchema>;

export type CorrectionRefusal = { ok: false; reason: "not-found" | "not-seller" | "not-correctable" | "stale" | AssetRejection };
export type CorrectionOutcome =
  | { ok: true; reviewStatus: ReviewStatus; reviewRevision: number }
  | CorrectionRefusal;

/** What the seller is told when the Listing itself refuses the Correction. */
export const correctionRefusalMessages = {
  "not-found": "Listing not found.",
  "not-seller": "Only the seller can edit this listing.",
  "not-correctable": "Listings cannot be edited after bidding opens.",
  stale: "This listing changed. Reload before editing again.",
} as const satisfies Record<Exclude<CorrectionRefusal["reason"], AssetRejection>, string>;

const refuse = (reason: CorrectionRefusal["reason"]): CorrectionRefusal => ({ ok: false, reason });

/**
 * Replaces the Listing's authored details and returns it to Awaiting review in
 * the same guarded save. Refused unless the user is the seller, bidding has not
 * opened and the Listing is unchanged since the seller loaded it.
 */
export async function correctListing({ listingId, sellerId }: CorrectionTarget, { revision, data, coverImage }: Correction): Promise<CorrectionOutcome> {
  const repository = getNativeRepositories().listingAuthoring;
  const listing = await repository.find(listingId);
  if (!listing) return refuse("not-found");
  const { correct } = listingCapabilities(listing, { id: sellerId }, Date.now());
  if (!correct.allowed) return refuse(correct.reason === "not-seller" ? correct.reason : "not-correctable");
  if (revision !== listing.reviewRevision) return refuse("stale");

  const assets = await checkListingAssets(sellerId, data, { images: listing.images, vehicleRecords: listing.vehicleRecords, listingId });
  if (!assets.ok) return assets;
  const cover = coverImage && data.images.includes(coverImage) ? coverImage : data.images[0];
  const awaitingReview = { reviewStatus: "PENDING" as const, reviewNote: null, reviewRevision: revision + 1 };
  const changes = { ...data, vin: data.vin || null, coverImage: cover, ...awaitingReview };
  const saved = await repository.saveCorrection(listingId, sellerId, revision, changes, new Date());
  if (saved.count !== 1) return refuse("stale");
  return { ok: true, reviewStatus: awaitingReview.reviewStatus, reviewRevision: awaitingReview.reviewRevision };
}
