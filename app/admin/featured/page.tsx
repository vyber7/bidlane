import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import AuctionPhoto from "@/app/components/AuctionPhoto";
import { describeAuction } from "@/domain/auction/auction-display";
import { homeSpotlight, inventoryPage } from "@/domain/auction/auction-inventory";
import { auctionPhase } from "@/domain/auction/auction-lifecycle";
import { listingTitle } from "@/domain/listing/listing-display";
import { getFeatureInventory } from "@/server/listing/listing-feature";
import FeatureToggle from "./FeatureToggle";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Featured Auctions", robots: { index: false, follow: false } };

export default async function FeaturedAuctions({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const result = await getFeatureInventory();
  if (!result.ok) {
    if (result.reason === "signed-out") redirect("/signin?callbackUrl=%2Fadmin%2Ffeatured");
    notFound();
  }

  const { listings, now } = result;
  const { featured, rotation } = homeSpotlight(listings, now);
  const requested = Number((await searchParams).page);
  const { listings: items, previousPage, nextPage } = inventoryPage(
    listings, Number.isSafeInteger(requested) && requested > 0 ? requested : 1,
  );

  return (
    <div className="mx-auto max-w-6xl px-4 pb-12 pt-24 sm:px-6 lg:px-8">
      <Link href="/admin" className="text-sm font-bold underline"><span aria-hidden="true">←</span> Administration</Link>
      <h1 className="mt-5 text-3xl font-black">Featured Auctions</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">
        The homepage shows only listings with photos when any are available. Auctions accepting bids
        come first. Within each group, featured auctions take priority, then the newest listings.
        After the first auction, the hero cycles through the other eligible featured auctions every five seconds.
      </p>
      {featured ? (
        <>
          <p aria-live="polite" className="mt-6 border-l-4 border-amber-400 pl-3 text-sm">
            Current homepage hero <Link href="/" className="ml-1 font-bold underline">{listingTitle(featured)}</Link>
            {rotation.length > 1 && ` (first of ${rotation.length})`}
          </p>
          <ul className="mt-5 divide-y rounded-2xl border border-slate-200 bg-white">
            {items.map((listing) => {
              const title = listingTitle(listing);
              const photo = listing.coverImage || listing.images[0];
              const phase = auctionPhase(listing, now);
              const label = phase.phase === "open" && phase.bidding.accepting
                ? "Accepting bids" : describeAuction(listing, phase, null).headline;
              return (
                <li key={listing.id} className="grid grid-cols-[1fr_auto] items-center gap-3 p-4 sm:p-5">
                  <Link href={`/listing/${listing.id}`} className="flex min-w-0 items-center gap-3 hover:underline">
                    <div className="w-16 shrink-0 sm:w-24">
                      <AuctionPhoto src={photo} alt="" sizes="(min-width: 640px) 96px, 64px" className="rounded-lg" />
                    </div>
                    <div className="min-w-0">
                      <p className="break-words font-bold">{title}</p>
                      <p className="mt-1 text-xs text-slate-600">{label}{!photo && " · No photo"} · {listing.location}</p>
                    </div>
                  </Link>
                  <FeatureToggle id={listing.id} title={title} isFeatured={listing.isFeatured} />
                </li>
              );
            })}
          </ul>
          {(previousPage || nextPage) && (
            <nav aria-label="Auction pages" className="mt-6 flex gap-5 text-sm font-bold">
              {previousPage && <Link href={`/admin/featured?page=${previousPage}`} className="underline">Previous Page</Link>}
              {nextPage && <Link href={`/admin/featured?page=${nextPage}`} className="underline">Next Page</Link>}
            </nav>
          )}
        </>
      ) : <p className="mt-6 text-sm text-slate-600">No public auctions to feature yet.</p>}
    </div>
  );
}
