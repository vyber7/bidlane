"use client";

import clsx from "clsx";
import Image, { type ImageProps } from "next/image";
import { CldImage } from "next-cloudinary";
import { DEFAULT_VEHICLE_IMAGE } from "@/domain/listing/listing-display";

type AuctionPhotoProps = Pick<ImageProps, "alt" | "className" | "loading" | "fetchPriority" | "onLoad" | "onError"> & {
  src?: string | null;
  sizes: string;
};

/** Cloudinary scales both dimensions for each responsive source. Keep the same frame for missing photos. */
export default function AuctionPhoto({ src, alt, className, ...props }: AuctionPhotoProps) {
  const image = {
    ...props,
    width: 1200,
    height: 900,
    className: clsx("aspect-auction w-full object-cover", className),
  };

  return src ? (
    <CldImage src={src} alt={alt} crop="fill" {...image} />
  ) : (
    <Image src={DEFAULT_VEHICLE_IMAGE} alt={alt} {...image} />
  );
}
