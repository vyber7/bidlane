import { toPublicListing } from "@/domain/listing/listing-codec";
import { checkAdmin } from "@/server/auth/admin";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { getReadRepositories } from "@/server/platform/read-repositories";

export async function getFeatureInventory() {
  const access = await checkAdmin();
  if (!access.ok) return access;
  const listings = await getReadRepositories().listings.public();
  return {
    ok: true,
    listings: listings.map((listing) => toPublicListing(listing)),
    now: Date.now(),
  } as const;
}

/** The route adapter authorizes the administrator. The write checks visibility at save time. */
export async function setListingFeatured(id: string, isFeatured: boolean) {
  const found = await getNativeRepositories().listingAuthoring.setFeatured(id, isFeatured, new Date());
  if (!found) return { ok: false, reason: "not-found" } as const;
  return { ok: true, isFeatured } as const;
}
