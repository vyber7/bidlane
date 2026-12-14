import Link from "next/link";
import { FiArrowRight } from "react-icons/fi";
import { inventoryHref, type homeSpotlight } from "@/domain/auction/auction-inventory";
import { listingTitle } from "@/domain/listing/listing-display";
import FeaturedAuction from "./FeaturedAuction";
import FeaturedCarousel from "./FeaturedCarousel";
import ListingPreviewLink from "./ListingPreviewLink";
import WatchAuctionButton from "./WatchAuctionButton";

type Spotlight = ReturnType<typeof homeSpotlight>;

const browseLabels = {
  LIVE: "Browse Live Auctions",
  UPCOMING: "Explore Coming Soon",
  ENDED: "Explore Auction Results",
} satisfies Record<NonNullable<Spotlight["browse"]>, string>;

// The loading route shares the hero layout while inventory is still streaming.
export default function HomeHero({ spotlight, currentUserId }: {
  spotlight?: Spotlight;
  currentUserId?: string | null;
}) {
  const { featured, rotation, comingNext, browse } = spotlight ?? {};
  const hasTeaser = !spotlight || !!comingNext;
  const primary = "inline-flex min-h-11 items-center gap-2 rounded-full bg-amber-400 px-4 py-3 text-xs font-bold text-slate-950 transition-colors hover:bg-amber-300 focus-visible:outline-amber-400 lg:px-5 lg:text-sm";

  if (spotlight && !featured) {
    return (
      <section className="bg-slate-950 px-4 py-12 text-center text-white sm:py-16">
        <h1 className="text-balance text-3xl font-black tracking-tight sm:text-5xl">Have a Car Worth Sharing?</h1>
        <p className="mb-6 mt-3 text-slate-300">Be the first to list your car in our next round of auctions.</p>
        <Link href="/submit-listing" className={primary}>Sell Your Car <FiArrowRight aria-hidden="true" /></Link>
      </section>
    );
  }

  return (
    <section className="bg-slate-950 text-white">
      <div className="mx-auto grid max-w-6xl items-center gap-6 px-4 py-6 sm:px-6 sm:py-8 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-x-10 lg:px-8">
        <div className={hasTeaser ? "md:self-end" : undefined}>
          <h1 className="text-[clamp(2rem,9vw,3.25rem)] font-black leading-[1.04] tracking-[-0.045em] md:text-[min(4.6vw,3.25rem)]">
            Great cars. <span className="block">Worth the chase.</span>
          </h1>
          <p className="mt-3 text-sm text-slate-300 lg:mt-4 lg:text-lg">
            Buy and sell enthusiast cars at auction.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 lg:mt-6 lg:gap-x-6">
            {browse ? (
              <Link href={inventoryHref(browse)} className={primary}>
                {browseLabels[browse]} <FiArrowRight aria-hidden="true" />
              </Link>
            ) : (
              <div className="h-11 w-44 motion-safe:animate-pulse rounded-full bg-amber-400/60 lg:w-52" />
            )}
            <Link href="/submit-listing" className="inline-flex min-h-11 items-center text-xs font-semibold text-white underline decoration-white/40 underline-offset-4 hover:decoration-amber-400 focus-visible:outline-amber-400 lg:text-sm">
              Sell Your Car
            </Link>
          </div>
        </div>

        <div className={hasTeaser ? "min-w-0 md:col-start-2 md:row-span-2 md:row-start-1" : "min-w-0"}>
          {rotation && rotation.length > 1 ? (
            <FeaturedCarousel listings={rotation} currentUserId={currentUserId} />
          ) : featured ? (
            <FeaturedAuction key={featured.id} listing={featured} currentUserId={currentUserId} />
          ) : (
            <div aria-hidden="true" className="flex aspect-auction flex-col justify-end gap-2 rounded-xl bg-slate-800 p-4 motion-safe:animate-pulse lg:p-5">
              <div className="h-6 w-2/3 rounded bg-white/15" />
              <div className="h-4 w-1/2 rounded bg-white/10" />
            </div>
          )}
        </div>

        {!spotlight && <div aria-hidden="true" className="h-14 md:mb-5 md:self-end lg:h-16" />}
        {comingNext && (
          <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-white/15 pt-3 md:mb-5 md:self-end lg:pt-5">
            <div className="min-w-0 flex-[1_1_9rem]">
              <p className="text-xs font-medium text-slate-400">Coming next</p>
              <ListingPreviewLink
                listingId={comingNext.id}
                coverImage={comingNext.coverImage || comingNext.images[0]}
                className="mt-1 inline-block break-words text-sm font-semibold hover:text-amber-400 focus-visible:outline-amber-400 lg:text-base"
              >
                {listingTitle(comingNext)}
              </ListingPreviewLink>
            </div>
            <WatchAuctionButton key={comingNext.id} listing={comingNext} currentUserId={currentUserId} />
          </div>
        )}
      </div>
    </section>
  );
}
