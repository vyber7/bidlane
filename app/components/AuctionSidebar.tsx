import { auctionSidebarLimit } from "@/domain/auction/auction-inventory";
import type { PublicListing } from "@/domain/listing/listing-codec";
import Link from "next/link";
import { FiArrowRight } from "react-icons/fi";

import SideListingBox from "@/app/components/SideListingBox";

interface AuctionSidebarProps {
  auctions: PublicListing[] | null;
  variant: "sold" | "live";
}

const AuctionSidebar: React.FC<AuctionSidebarProps> = ({ auctions, variant }) => {
  const live = variant === "live";
  const heading = live ? "Live Auctions" : "Recently Sold";
  return (
    <aside aria-label={heading} className={`h-fit${live ? "" : " lg:sticky lg:top-[calc(var(--site-header-height)+1rem)]"}`}>
      <h2 className="mb-4 text-lg font-bold">
        {heading}
      </h2>

      {auctions?.length === 0 ? (
        <p className="text-sm text-slate-500">
          {live
            ? "No other live auctions to show right now."
            : "No sold auctions to show yet."}
        </p>
      ) : (
        <div className="grid grid-cols-3 gap-px overflow-hidden rounded-2xl md:grid-cols-4 lg:grid-cols-2">
          {auctions === null
            ? Array.from({ length: auctionSidebarLimit }, (_, index) => (
                <div key={index} className="aspect-auction motion-safe:animate-pulse bg-slate-200" />
              ))
            : auctions.map((auction) => <SideListingBox key={auction.id} auction={auction} />)}
        </div>
      )}

      <Link
        href={live ? "/?status=live#auctions" : "/?status=ended#auctions"}
        className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-slate-950 transition hover:text-amber-600"
      >
        {live ? "View All Live Auctions" : "View All Results"}{" "}
        <FiArrowRight aria-hidden="true" />
      </Link>
    </aside>
  );
};

export default AuctionSidebar;
