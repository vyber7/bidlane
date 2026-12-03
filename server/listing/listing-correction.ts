import { createHash } from "node:crypto";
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
 * photos and vehicle records, saved at the revision the seller loaded, and the
 * key a retry of it is sent with.
 */
export type Correction = z.output<typeof listingCorrectionSchema>;

export type CorrectionRefusal = { ok: false; reason: "not-found" | "not-seller" | "not-correctable" | "stale" | "key-reused" | AssetRejection };
export type CorrectionOutcome =
  | { ok: true; reviewStatus: ReviewStatus; reviewRevision: number }
  | CorrectionRefusal;

/** What the seller is told when the Listing itself refuses the Correction. */
export const correctionRefusalMessages = {
  "not-found": "Listing not found.",
  "not-seller": "Only the seller can edit this listing.",
  "not-correctable": "Listings cannot be edited after bidding opens.",
  stale: "This listing changed. Reload before editing again.",
  "key-reused": "This correction key was already used for different changes.",
} as const satisfies Record<Exclude<CorrectionRefusal["reason"], AssetRejection>, string>;

const refuse = (reason: CorrectionRefusal["reason"]): CorrectionRefusal => ({ ok: false, reason });

type Recorded = { userId: string; lastCorrectionKey: string | null; lastCorrectionDigest: string | null; lastCorrectionRevision: number | null };

/** Identifies a Correction's content, so a retry with its key can be told from a key reused for other changes. */
const digest = ({ revision, data, coverImage }: Correction) =>
  createHash("sha256").update(JSON.stringify({ revision, data, coverImage: coverImage ?? null })).digest("base64url");

/**
 * The recorded result when this Correction is the seller's last applied one:
 * its key matches, so it is a retry. Null when it is not.
 */
function replayed(listing: Recorded, sellerId: string, key: string, content: string): CorrectionOutcome | null {
  if (listing.userId !== sellerId || listing.lastCorrectionKey !== key || listing.lastCorrectionRevision === null) return null;
  if (listing.lastCorrectionDigest !== content) return refuse("key-reused");
  return { ok: true, reviewStatus: "PENDING", reviewRevision: listing.lastCorrectionRevision };
}

/**
 * Replaces the Listing's authored details and returns it to Awaiting review in
 * the same guarded save. Refused unless the user is the seller, bidding has not
 * opened and the Listing is unchanged since the seller loaded it. A retry of the
 * seller's last applied Correction, with the same key and content, returns the
 * result it produced instead of being refused as stale.
 */
export async function correctListing({ listingId, sellerId }: CorrectionTarget, correction: Correction): Promise<CorrectionOutcome> {
  const { revision, data, coverImage, correctionKey } = correction;
  const repository = getNativeRepositories().listingAuthoring;
  const listing = await repository.find(listingId);
  if (!listing) return refuse("not-found");
  const content = digest(correction);
  const replay = replayed(listing, sellerId, correctionKey, content);
  if (replay) return replay;
  const { correct } = listingCapabilities(listing, { id: sellerId }, Date.now());
  if (!correct.allowed) return refuse(correct.reason === "not-seller" ? correct.reason : "not-correctable");
  if (revision !== listing.reviewRevision) return refuse("stale");

  const assets = await checkListingAssets(sellerId, data, { images: listing.images, vehicleRecords: listing.vehicleRecords, listingId });
  if (!assets.ok) return assets;
  const cover = coverImage && data.images.includes(coverImage) ? coverImage : data.images[0];
  const awaitingReview = { reviewStatus: "PENDING" as const, reviewNote: null, reviewRevision: revision + 1 };
  const recorded = { lastCorrectionKey: correctionKey, lastCorrectionDigest: content };
  const changes = { ...data, vin: data.vin || null, coverImage: cover, ...awaitingReview, ...recorded };
  const saved = await repository.saveCorrection(listingId, sellerId, revision, changes, new Date());
  if (saved.count !== 1) {
    // A concurrent retry of this Correction may have applied it first.
    const current = await repository.find(listingId);
    return (current && replayed(current, sellerId, correctionKey, content)) ?? refuse("stale");
  }
  return { ok: true, reviewStatus: awaitingReview.reviewStatus, reviewRevision: awaitingReview.reviewRevision };
}
