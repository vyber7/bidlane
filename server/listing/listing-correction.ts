import { createHash } from "node:crypto";
import type { z } from "@/domain/schemas/zod";
import type { listingCorrectionSchema } from "@/domain/schemas/listing";
import type { ReviewStatus } from "@/domain/listing/listing-codec";
import { scheduleNotification } from "@/domain/notifications/notifications";
import { saveNotifications } from "@/server/notifications/notifications";
import { publishScheduleChange } from "@/server/auction/auction-opening";
import { runCommandTransaction } from "@/server/platform/command-transaction";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import type { AuthoredListing, CorrectionRecord } from "@/prisma/native/listing-authoring";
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
  "key-reused": "These changes don’t match the save you’re retrying. Reload this listing and try again.",
} as const satisfies Record<Exclude<CorrectionRefusal["reason"], AssetRejection>, string>;

const refuse = (reason: CorrectionRefusal["reason"]): CorrectionRefusal => ({ ok: false, reason });

/** What the Listing records of its last applied Correction, or nulls before its first. */
type RecordedCorrection = Pick<AuthoredListing, "userId" | "reviewStatus" | "reviewRevision"> & { [field in keyof CorrectionRecord]: CorrectionRecord[field] | null };

/**
 * Identifies a Correction's content, so a retry with its key can be told from a
 * key reused for other changes. It digests the schema-parsed Correction, not the
 * raw request: a schema change between an attempt and its retry changes the
 * digest, so that retry is refused as a reused key.
 */
const digestOf = ({ revision, data, coverImage }: Correction) =>
  createHash("sha256").update(JSON.stringify({ revision, data, coverImage: coverImage ?? null })).digest("base64url");

/**
 * The outcome of a retry of the seller's last applied Correction: its key
 * matches, so it is that Correction again. Null when it is not a retry. The
 * seller's write is confirmed applied, and the outcome carries the Listing's
 * current Review status and revision, which a Review may have moved on since,
 * so the seller's next Correction is sent at the revision the Listing is at.
 */
function replayOutcome(listing: RecordedCorrection, sellerId: string, key: string, digest: string): CorrectionOutcome | null {
  if (listing.userId !== sellerId || listing.lastCorrectionKey !== key || listing.lastCorrectionRevision === null) return null;
  if (listing.lastCorrectionDigest !== digest) return refuse("key-reused");
  return { ok: true, reviewStatus: listing.reviewStatus ?? "PENDING", reviewRevision: listing.reviewRevision };
}

/**
 * Replaces the Listing's authored details and returns it to Awaiting review in
 * the same guarded save. Refused unless the user is the seller, bidding has not
 * opened and the Listing is unchanged since the seller loaded it. A retry of the
 * seller's last applied Correction, with the same key and content, is confirmed
 * applied instead of being refused as stale.
 */
export async function correctListing({ listingId, sellerId }: CorrectionTarget, correction: Correction): Promise<CorrectionOutcome> {
  const { revision, data, coverImage, correctionKey } = correction;
  const repository = getNativeRepositories().listingAuthoring;
  const listing = await repository.find(listingId);
  if (!listing) return refuse("not-found");
  const digest = digestOf(correction);
  const replay = replayOutcome(listing, sellerId, correctionKey, digest);
  if (replay) return replay;
  const { correct } = listingCapabilities(listing, { id: sellerId }, Date.now());
  if (!correct.allowed) return refuse(correct.reason === "not-seller" ? correct.reason : "not-correctable");
  if (revision !== listing.reviewRevision) return refuse("stale");

  const assets = await checkListingAssets(sellerId, data, { images: listing.images, vehicleRecords: listing.vehicleRecords, listingId });
  if (!assets.ok) return assets;
  const cover = coverImage && data.images.includes(coverImage) ? coverImage : data.images[0];
  const awaitingReview = { reviewStatus: "PENDING" as const, reviewNote: null, reviewRevision: revision + 1 };
  const record: CorrectionRecord = { lastCorrectionKey: correctionKey, lastCorrectionDigest: digest, lastCorrectionRevision: awaitingReview.reviewRevision };
  const changes = { ...data, vin: data.vin || null, coverImage: cover, ...awaitingReview, ...record };
  const { scheduleId } = listing;
  // Corrections without a schedule remain single-document writes. A scheduled
  // one must also record its cancellation, including on an uncertain retry.
  const saved = scheduleId ? await runCommandTransaction(async tx => {
    const now = new Date();
    if (!listingCapabilities(listing, { id: sellerId }, now.getTime()).correct.allowed) return { ok: false } as const;
    const updated = await tx.listingAuthoring.saveCorrection(listingId, sellerId, revision, changes, now, scheduleId);
    if (!updated.count) return { ok: false } as const;
    const users = await saveNotifications(tx, [scheduleNotification(listing, scheduleId, "cancelled", now)]);
    return { ok: true, users } as const;
  }, { afterCommit: ({ users }) => publishScheduleChange(listingId, users) }) :
    { ok: (await repository.saveCorrection(listingId, sellerId, revision, changes, new Date())).count === 1 };
  if (!saved.ok) {
    // A concurrent retry of this Correction may have applied it first.
    const current = await repository.find(listingId);
    return (current && replayOutcome(current, sellerId, correctionKey, digest)) ?? refuse("stale");
  }
  return { ok: true, reviewStatus: awaitingReview.reviewStatus, reviewRevision: awaitingReview.reviewRevision };
}
