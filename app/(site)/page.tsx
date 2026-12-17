import { getNativeRepositories } from "@/server/platform/native-repositories";
import type { Metadata } from "next";
import { getReadRepositories } from "@/server/platform/read-repositories";
import getCurrentUser from "@/server/queries/getCurrentUser";
import AuctionBrowser from "./components/AuctionBrowser";
import HomeHero from "./components/HomeHero";
import LatestBids from "./components/LatestBids";
import { toPublicListing } from "@/domain/listing/listing-codec";
import { homeSpotlight } from "@/domain/auction/auction-inventory";

export const dynamic = "force-dynamic";

// Filtered and sorted views (?status=…) are the same page to search engines.
export const metadata: Metadata = { alternates: { canonical: "/" } };

/**
 * Reads the public inventory and notes when it was read. The whole page, and
 * the browser after hydration, judge every Auction phase at that one moment.
 */
async function readHomeInventory() {
  const repositories = getReadRepositories();
  const [publicListings, currentUser] = await Promise.all([
    repositories.listings.public(),
    getCurrentUser(),
  ]);
  const [latestBids, savedSearches] = await Promise.all([
    repositories.bids.latestForListings(publicListings),
    currentUser ? getNativeRepositories().savedSearches.list(currentUser.id) : [],
  ]);
  return { publicListings, currentUser, latestBids, savedSearches, now: Date.now() };
}

export default async function Home() {
  const { publicListings, currentUser, latestBids, savedSearches, now } = await readHomeInventory();
  const listings = publicListings.map((listing) => toPublicListing(listing, currentUser?.id));

  return (
    <div className="bg-stone-50 pb-16 pt-[var(--site-nav-height)]">
      <HomeHero spotlight={homeSpotlight(listings, now)} currentUserId={currentUser?.id} />

      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 pt-4 sm:px-6 sm:pt-6 lg:px-8">
        <LatestBids bids={latestBids} />

        <section
          id="auctions"
          tabIndex={-1}
          aria-labelledby="inventory-title"
        >
          <h2 id="inventory-title" className="sr-only">
            Inventory
          </h2>

          <AuctionBrowser savedSearches={savedSearches} listings={listings} now={now} currentUserId={currentUser?.id} />
        </section>
      </div>
    </div>
  );
}
