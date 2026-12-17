import { randomBytes, randomUUID } from "node:crypto";
import { canRelist } from "@/domain/listing/listing-capabilities";
import { vehicleFields } from "@/domain/listing/vehicle-details";
import { draftPayloadSchema } from "@/domain/schemas/listing-draft";
import { readVehicleRecords } from "@/domain/schemas/vehicle-trust";
import { isDuplicateKey } from "@/prisma/native/transaction-errors";
import { runCommandTransaction } from "@/server/platform/command-transaction";
import { relistingMedia } from "@/server/uploads/uploaded-assets";

/** One successor per eligible Auction. Never overwrite a seller's work on retry. */
export async function relistVehicle(userId: string, listingId: string) {
  const open = () => runCommandTransaction(async (tx) => {
    const source = await tx.listingAuthoring.find(listingId);
    if (!source || !canRelist(source, userId)) return { ok: false, reason: "not-found" } as const;

    const existing = (await tx.drafts.relistings(userId, [source.id])).get(source.id);
    if (existing) return { ok: true, ...existing, mediaSkipped: false } as const;

    // Drafts use the first photo as cover. Corrections can choose any gallery photo.
    const images = [...source.images];
    const cover = source.coverImage ? images.indexOf(source.coverImage) : -1;
    if (cover > 0) images.unshift(...images.splice(cover, 1));
    const records = readVehicleRecords(source.vehicleRecords);
    const media = await relistingMedia(userId, source.id, images, records);
    if (!media.ok) return media;

    const details = Object.fromEntries(vehicleFields.map(({ id }) => [id, String(source[id] ?? "")]));
    const parsed = draftPayloadSchema.safeParse({
      details, images: media.images, vehicleRecords: media.vehicleRecords, photoChecklist: [], step: 0,
    });
    if (!parsed.success) return { ok: false, reason: "incompatible" } as const;
    const draft = await tx.drafts.create({
      id: randomBytes(12).toString("hex"), userId, relistedFromId: source.id,
      payload: parsed.data, lastSaveKey: randomUUID(),
    }, new Date());
    const mediaSkipped = media.images.length !== images.length ||
      (Array.isArray(source.vehicleRecords) && media.vehicleRecords.length !== source.vehicleRecords.length);
    return { ok: true, draftId: draft.id, publishedListingId: null, mediaSkipped } as const;
  });

  try {
    return await open();
  } catch (error) {
    // A simultaneous request may have claimed the unique source index first.
    if (isDuplicateKey(error)) return open();
    throw error;
  }
}
