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
    <aside aria-label={heading} className={`h-fit rounded-2xl border border-slate-200 bg-slate-50 p-5${live ? "" : " lg:sticky lg:top-[calc(var(--site-header-height)+1rem)]"}`}>
      <h2 className="mt-2 text-xl font-bold text-slate-950">
        {heading}
      </h2>

      {auctions?.length === 0 ? (
        <p className="mt-5 rounded-xl bg-white p-4 text-sm text-slate-500">
          {live
            ? "No other live auctions to show right now."
            : "No sold auctions to show yet."}
        </p>
      ) : (
        <div className="mt-5 grid grid-cols-2 gap-2">
          {auctions === null
            ? Array.from({ length: 4 }, (_, index) => (
                <div key={index} className="aspect-[4/3] motion-safe:animate-pulse rounded-lg bg-slate-200" />
              ))
            : auctions.map((auction) => <SideListingBox key={auction.id} auction={auction} />)}
        </div>
      )}

      <div className="mt-5 border-t border-slate-200 pt-4">
        <Link
          href={live ? "/?status=live#auctions" : "/?status=ended#auctions"}
          className="inline-flex items-center gap-2 text-sm font-bold text-slate-950 transition hover:text-amber-600"
        >
          {live ? "View All Live Auctions" : "View All Results"}{" "}
          <FiArrowRight aria-hidden="true" />
        </Link>
      </div>
    </aside>
  );
};

export default AuctionSidebar;
