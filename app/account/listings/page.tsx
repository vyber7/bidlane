import type { Metadata } from "next";
import ListingDrafts from "@/app/account/components/ListingDrafts";
import { serializeDraft } from "@/server/listing/listing-submission";
import ListingsDashboard from "@/app/account/components/ListingsDashboard";
import { getAccountUser } from "@/server/queries/current-user";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { getReadRepositories } from "@/server/platform/read-repositories";
import { toSellerListing } from "@/domain/listing/listing-codec";
import { reviewLabel } from "@/domain/listing/listing-review-rules";
import { listingTitle } from "@/domain/listing/listing-display";
import { canRelist } from "@/domain/listing/listing-capabilities";

const MyListings = async () => {
  const currentUser = await getAccountUser();
  if (!currentUser) return null;

  const [uploaded, watching, drafts] = await Promise.all([
    getReadRepositories().listings.owned(currentUser.id),
    getNativeRepositories().engagement.watchlist(currentUser.id),
    getNativeRepositories().drafts.list(currentUser.id),
  ]);
  const eligibleIds = new Set(uploaded.filter((listing) => canRelist(listing, currentUser.id)).map(({ id }) => id));
  const relistings = await getNativeRepositories().drafts.relistings(currentUser.id, [...eligibleIds]);

  return (
    <div>
      <ListingDrafts drafts={drafts.map((draft) => {
        const saved = serializeDraft(draft);
        return { id: saved.id, revision: saved.revision, title: listingTitle(saved.payload.details), photoCount: saved.payload.images.length, updatedAt: saved.updatedAt };
      })} />
      <ListingsDashboard
        uploaded={uploaded.map((listing) => ({
          ...toSellerListing(listing, currentUser),
          reviewLabel: reviewLabel(listing),
          relisting: eligibleIds.has(listing.id) ? relistings.get(listing.id) ?? null : undefined,
        }))}
        initialWatching={watching}
        currentUserId={currentUser.id}
      />
    </div>
  );
};

export const metadata: Metadata = { title: "Your Listings" };

export default MyListings;
