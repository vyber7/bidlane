"use client";

import { DEFAULT_VEHICLE_IMAGE } from "@/domain/listing/listing-display";
import { CldImage } from "next-cloudinary";
import Image from "next/image";

/** The Listing's cover photo, read-only. Sellers choose it in the Listing editor. */
interface CoverImageProps {
  url?: string;
  alt?: string;
}

const CoverImage: React.FC<CoverImageProps> = ({ url, alt = "Vehicle cover photo" }) => (
  <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
    {url ? (
      <CldImage
        key={url}
        width={1200}
        height={800}
        src={url}
        crop="fill"
        alt={alt}
        priority
        sizes="(min-width: 1024px) 700px, 100vw"
        className="aspect-[3/2] w-full object-cover"
      />
    ) : (
      <Image
        src={DEFAULT_VEHICLE_IMAGE}
        alt="Vehicle photo not yet available"
        width={1200}
        height={800}
        priority
        sizes="(min-width: 1024px) 700px, 100vw"
        className="aspect-[3/2] w-full object-cover"
      />
    )}
  </div>
);

export default CoverImage;
