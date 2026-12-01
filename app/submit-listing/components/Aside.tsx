import type { PublicListing } from "@/domain/listing/listing-codec";
import Link from "next/link";
import { FiArrowRight } from "react-icons/fi";

import SideListingBox from "@/app/components/SideListingBox";

interface AsideProps {
  auctions: PublicListing[];
  variant?: "sold" | "live";
}

const Aside: React.FC<AsideProps> = ({ auctions, variant = "sold" }) => {
  const live = variant === "live";
  const heading = live ? "Live Auctions" : "Recently Sold";
  return (
    <aside aria-label={heading} className={`h-fit rounded-2xl border border-slate-200 bg-slate-50 p-5${live ? "" : " lg:sticky lg:top-[calc(var(--site-header-height)+1rem)]"}`}>
      <h2 className="mt-2 text-xl font-bold text-slate-950">
        {heading}
      </h2>

      {auctions.length > 0 ? (
        <div className={`mt-5 grid gap-3 sm:grid-cols-2 ${live ? "xl:grid-cols-4" : "lg:grid-cols-1"}`}>
          {auctions.map((auction) => (
            <SideListingBox
              key={auction.id}
              auction={auction}
              variant={variant}
            />
          ))}
        </div>
      ) : (
        <p className="mt-5 rounded-xl bg-white p-4 text-sm text-slate-500">
          {live
            ? "No other live auctions to show right now."
            : "No sold auctions to show yet."}
        </p>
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

export default Aside;
