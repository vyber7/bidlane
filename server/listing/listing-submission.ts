import { type AssetRejection, checkListingAssets } from "@/server/uploads/uploaded-assets";
import type { DraftRecord } from "@/prisma/native/drafts";
import { isDuplicateKey, isTransactionContention } from "@/prisma/native/transaction-errors";
import { commandTransactionLimits } from "@/server/platform/command-transaction";
import type { z } from "@/domain/schemas/zod";
import { getNativeRepositories, withNativeTransaction } from "@/server/platform/native-repositories";
import { listingSchema } from "@/domain/schemas/listing";
import { emptyDraftPayload, draftPayloadSchema, type createDraftSchema, type updateDraftSchema, type ListingDraftDTO } from "@/domain/schemas/listing-draft";

// Drafts and Submission. Every command returns success or a refusal naming
// its reason; routes decide how each refusal is answered.

/**
 * Why a Draft command was refused.
 * - not-found: no such Draft for this seller (deleted Drafts read as missing).
 * - deleted: a create retry reached a Draft deleted on another device.
 * - submitted: the Draft was already submitted, so it can no longer change.
 * - stale: the Draft changed in another tab or device since it was loaded.
 * - busy: the save met transaction contention; retrying it is safe.
 */
export type DraftRefusalReason = "not-found" | "deleted" | "submitted" | "stale" | "busy";
type Refusal<R extends DraftRefusalReason> = { ok: false; reason: R };

/** What the seller is told for each refusal. */
export const draftRefusalMessages = {
  "not-found": "Draft not found.",
  deleted: "This draft was deleted. Start a new draft from your account.",
  submitted: "This draft has already been submitted. Open the listing from your account.",
  stale: "This draft changed in another tab or device. Reload to see the latest saved version before editing again.",
  busy: "Your draft could not be saved. Please try again.",
} as const satisfies Record<DraftRefusalReason, string>;

export type DraftOutcome<R extends DraftRefusalReason> = { ok: true; draft: ListingDraftDTO } | Refusal<R>;

const refuse = <R extends DraftRefusalReason>(reason: R): Refusal<R> => ({ ok: false, reason });
const saved = (draft: ListingDraftDTO) => ({ ok: true, draft }) as const;

/** The Draft as the seller sees it. A deleted Draft has no such view. */
export function serializeDraft(draft: DraftRecord): ListingDraftDTO {
  if (draft.deletedAt) throw new Error("Draft not found: a deleted Draft has no saved view.");
  return { id: draft.id, revision: draft.revision, updatedAt: draft.updatedAt.toISOString(), payload: draftPayloadSchema.parse(draft.payload), publishedListingId: draft.publishedListingId };
}
const sameSave = (draft: DraftRecord, input: { saveKey: string; payload: unknown }) => draft.lastSaveKey === input.saveKey && JSON.stringify(draftPayloadSchema.parse(draft.payload)) === JSON.stringify(input.payload);

/** Reads the seller's own Draft. */
export async function getDraft(userId: string, id: string): Promise<DraftOutcome<"not-found">> {
  const draft = await getNativeRepositories().drafts.owned(id, userId);
  return draft ? saved(serializeDraft(draft)) : refuse("not-found");
}

/** Saves a new Draft. Replaying the same save returns the saved Draft. */
export async function createDraft(userId: string, input: z.output<typeof createDraftSchema>): Promise<DraftOutcome<"not-found" | "deleted" | "stale" | "busy"> | { ok: false; reason: AssetRejection }> {
  const create = () => withNativeTransaction(async (tx) => {
    const existing = await tx.drafts.find(input.id);
    if (existing) {
      if (existing.userId !== userId) return refuse("not-found");
      if (existing.deletedAt) return refuse("deleted");
      if (existing.publishedListingId || !sameSave(existing, input)) return refuse("stale");
      return saved(serializeDraft(existing));
    }
    const assets = await checkListingAssets(userId, input.payload);
    if (!assets.ok) return assets;
    const draft = await tx.drafts.create({ id: input.id, userId, payload: input.payload, lastSaveKey: input.saveKey }, new Date());
    return saved(serializeDraft(draft));
  }, commandTransactionLimits);
  try {
    try { return await create(); }
    catch (error) {
      // A concurrent create can win the _id index before our snapshot sees it.
      if (isDuplicateKey(error)) return await create();
      throw error;
    }
  } catch (error) {
    if (isTransactionContention(error)) return refuse("busy");
    throw error;
  }
}

/** Saves the seller's changes at the revision they loaded. Replaying the same save returns the saved Draft. */
export async function updateDraft(userId: string, id: string, input: z.output<typeof updateDraftSchema>): Promise<DraftOutcome<"not-found" | "submitted" | "stale"> | { ok: false; reason: AssetRejection }> {
  const existing = await getNativeRepositories().drafts.owned(id, userId);
  if (!existing) return refuse("not-found");
  if (existing.publishedListingId) return refuse("submitted");
  if (existing.lastSaveKey === input.saveKey) {
    if (!sameSave(existing, input)) return refuse("stale");
    return saved(serializeDraft(existing));
  }
  if (existing.revision !== input.revision) return refuse("stale");
  const assets = await checkListingAssets(userId, input.payload, draftPayloadSchema.parse(existing.payload));
  if (!assets.ok) return assets;
  const updatedAt = new Date();
  const updated = await getNativeRepositories().drafts.save(id, userId, input.revision, { payload: input.payload, lastSaveKey: input.saveKey }, updatedAt);
  if (updated.count !== 1) {
    const latest = await getNativeRepositories().drafts.owned(id, userId);
    if (latest && !latest.publishedListingId && sameSave(latest, input)) return saved(serializeDraft(latest));
    return refuse("stale");
  }
  return saved({ id, payload: input.payload, revision: input.revision + 1, updatedAt: updatedAt.toISOString(), publishedListingId: null });
}

/** Deletes the seller's unsubmitted Draft at the revision they loaded. */
export async function deleteDraft(userId: string, id: string, revision: number): Promise<{ ok: true } | Refusal<"not-found" | "stale">> {
  // Keep an empty marker so a delayed create retry cannot resurrect a draft
  // deleted on another device. Remove its saved fields and asset references.
  const deleted = await getNativeRepositories().drafts.remove(id, userId, revision, emptyDraftPayload, new Date());
  if (deleted.count === 1) return { ok: true };
  return refuse(await getNativeRepositories().drafts.owned(id, userId) ? "stale" : "not-found");
}

/**
 * Why Submission was refused. Besides the Draft refusals:
 * - unverified: the seller must verify their email before submitting a new Listing.
 * - incomplete: the saved Draft is not a complete Listing; `message` names the first problem.
 * - busy: the Listing changed while submitting; retrying with the same Draft is safe.
 */
export type SubmissionRefusal =
  | Refusal<"not-found" | "stale">
  | { ok: false; reason: "unverified" }
  | { ok: false; reason: "incomplete"; message: string }
  | { ok: false; reason: "busy" };
export type SubmissionOutcome = { ok: true; listingId: string } | SubmissionRefusal;

// Submission reports transaction contention as a retryable refusal. Retrying
// with the same Draft is safe because the submitted marker links it to one Listing.
export async function submitDraft(user: { id: string; emailVerified?: Date | null }, id: string, revision: number): Promise<SubmissionOutcome> {
  try {
    return await submitInTransaction(user, id, revision);
  } catch (error) {
    if (isTransactionContention(error)) return { ok: false, reason: "busy" };
    throw error;
  }
}

function submitInTransaction(user: { id: string; emailVerified?: Date | null }, id: string, revision: number) {
  const userId = user.id;
  return withNativeTransaction(async (tx): Promise<SubmissionOutcome> => {
    const draft = await tx.drafts.owned(id, userId);
    if (!draft) return refuse("not-found");
    if (draft.publishedListingId) {
      if (draft.revision !== revision) return refuse("stale");
      const listing = await tx.listingAuthoring.ownedListing(draft.publishedListingId, userId);
      if (!listing) return refuse("not-found");
      return { ok: true, listingId: listing.id };
    }
    if (draft.revision !== revision) return refuse("stale");
    if (!user.emailVerified) return { ok: false, reason: "unverified" };
    const payload = draftPayloadSchema.parse(draft.payload);
    const parsed = listingSchema.safeParse({ ...payload.details, images: payload.images, vehicleRecords: payload.vehicleRecords });
    if (!parsed.success) return { ok: false, reason: "incomplete", message: parsed.error.issues[0].message };
    const now = new Date();
    const listing = await tx.listingAuthoring.create(userId, parsed.data, now);
    const claimed = await tx.drafts.markSubmitted(id, userId, revision, listing.id, now);
    // A lost revision guard must roll back the Listing, so it throws to abort
    // the transaction and is reported as a stale Draft below.
    if (claimed.count !== 1) throw new LostRevisionGuard();
    // The submitted marker links retries to the same Listing without duplicating it.
    return { ok: true, listingId: listing.id };
  }, commandTransactionLimits).catch((error: unknown) => {
    if (error instanceof LostRevisionGuard) return refuse("stale");
    throw error;
  });
}

class LostRevisionGuard extends Error {}
