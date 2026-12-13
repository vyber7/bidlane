"use client";

import AuctionPhoto from "@/app/components/AuctionPhoto";

/** The Listing's cover photo, read-only. Sellers choose it in the Listing editor. */
interface CoverImageProps {
  url?: string;
  alt?: string;
}

const CoverImage: React.FC<CoverImageProps> = ({ url, alt = "Vehicle cover photo" }) => (
  <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
    <AuctionPhoto
      key={url}
      src={url}
      alt={url ? alt : "Vehicle photo not yet available"}
      loading="eager"
      fetchPriority="high"
      sizes="(min-width: 1024px) 724px, 100vw"
    />
  </div>
);

export default CoverImage;
