import type { VehicleRecord } from "@/domain/schemas/vehicle-trust";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import type { UploadKind } from "@/domain/uploads/upload-policy";

/** Why files may not be used: not BidLane uploads, not this user's for this purpose, or uploads aren't configured. */
export type AssetRejection = "file-not-uploaded" | "file-not-owned" | "uploads-unavailable";
export type AssetOutcome = { ok: true } | { ok: false; reason: AssetRejection };

function isOwnCloudUrl(value: string, cloud: string) {
  try {
    const url = new URL(value);
    return url.origin === "https://res.cloudinary.com" && !url.username && !url.password &&
      !url.search && !url.hash && url.pathname.startsWith(`/${cloud}/image/upload/`);
  } catch { return false; }
}

export async function checkOwnedAssets(input: {
  userId: string;
  kind: UploadKind;
  urls: readonly string[];
  existingUrls?: readonly string[];
  listingId?: string;
}): Promise<AssetOutcome> {
  // Legacy media is grandfathered only on the exact owned object being edited.
  // It cannot be imported into another draft, listing, account or media purpose.
  const existing = new Set(input.existingUrls ?? []);
  const urls = [...new Set(input.urls)].filter((url) => !existing.has(url));
  if (!urls.length) return { ok: true };
  const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME?.trim();
  if (!cloud) return { ok: false, reason: "uploads-unavailable" };
  if (urls.some((url) => !isOwnCloudUrl(url, cloud))) return { ok: false, reason: "file-not-uploaded" };
  // Registrations are immutable. This ownership read uses the independent
  // native pool even when the caller's listing/comment writes use a session.
  const owned = await getNativeRepositories().assets.findOwned({ userId: input.userId, kind: input.kind, urls, listingId: input.listingId });
  const allowed = new Set(owned.map((asset) => asset.url));
  return urls.every((url) => allowed.has(url)) ? { ok: true } : { ok: false, reason: "file-not-owned" };
}

export function recordUrls(records: unknown): string[] {
  if (!Array.isArray(records)) return [];
  return records.flatMap((record) => record && typeof record === "object" && typeof record.url === "string" ? [record.url] : []);
}

export async function checkListingAssets(userId: string, media: { images: readonly string[]; vehicleRecords?: unknown }, existing?: {
  images?: readonly string[];
  vehicleRecords?: unknown;
  listingId?: string;
}): Promise<AssetOutcome> {
  const photos = await checkOwnedAssets({ userId, kind: "PHOTO", urls: media.images, existingUrls: existing?.images, listingId: existing?.listingId });
  if (!photos.ok) return photos;
  return checkOwnedAssets({ userId, kind: "RECORD", urls: recordUrls(media.vehicleRecords), existingUrls: recordUrls(existing?.vehicleRecords), listingId: existing?.listingId });
}

/** Only registered uploads on the seller's source Listing can follow it into a new Draft. */
export async function relistingMedia(userId: string, listingId: string, images: string[], records: VehicleRecord[]) {
  const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME?.trim();
  if (!cloud && (images.length || records.length)) return { ok: false, reason: "uploads-unavailable" } as const;

  async function registered(kind: UploadKind, candidates: string[]) {
    const urls = candidates.filter((url) => cloud && isOwnCloudUrl(url, cloud));
    if (!urls.length) return new Set<string>();
    const owned = await getNativeRepositories().assets.findOwned({ userId, listingId, kind, urls });
    return new Set(owned.map(({ url }) => url));
  }
  const [photos, documents] = await Promise.all([
    registered("PHOTO", images),
    registered("RECORD", recordUrls(records)),
  ]);
  return {
    ok: true,
    images: images.filter((url) => photos.has(url)),
    vehicleRecords: records.filter(({ url }) => documents.has(url)),
  } as const;
}
