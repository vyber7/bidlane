"use client";

import useHorizontalSwipe from "@/app/hooks/useHorizontalSwipe";
import AuctionPhoto from "@/app/components/AuctionPhoto";
import CarouselArrows, { carouselButtonClass } from "@/app/components/CarouselArrows";
import styles from "@/app/components/Carousel.module.css";
import { FiX } from "react-icons/fi";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Image from "next/image";
import clsx from "clsx";
import { formatCount } from "@/domain/utils/format";

/** The Listing's photos, read-only. Sellers change photos in the Listing editor. */
interface GalleryProps {
  vehicleName?: string;
  initialImages: readonly string[];
}

const Gallery: React.FC<GalleryProps> = ({
  vehicleName = "Vehicle",
  initialImages,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [thumbnailSources, setThumbnailSources] = useState<
    Record<string, string>
  >({});
  const images = Array.from(new Set(initialImages));
  const requestedPhoto = Number(useSearchParams()?.get("photo"));
  const linkedPhoto = Number.isInteger(requestedPhoto) && requestedPhoto >= 1 && requestedPhoto <= images.length ? requestedPhoto - 1 : null;
  const [isOpen, setIsOpen] = useState(linkedPhoto !== null);
  const [preparedImage, setPreparedImage] = useState<string | null>(null);
  const [{ index: selectedImage, direction }, setSelection] = useState<{
    index: number;
    direction?: "previous" | "next";
  }>({ index: linkedPhoto ?? 0 });

  // Keep the two adjacent previews warm, including across the ends of the carousel.
  const previous = selectedImage === 0 ? images.length - 1 : selectedImage - 1;
  const next = selectedImage + 1 < images.length ? selectedImage + 1 : 0;
  const previewImages = images.filter((image, index) =>
    isOpen
      ? index === selectedImage || index === previous || index === next
      : image === preparedImage,
  );

  // Deep-link the open photo as ?photo=N so it can be shared or reloaded.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (isOpen && dialog && !dialog.open) dialog.showModal();
    // Only a photo requested by the URL is open before the first click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (isOpen) url.searchParams.set("photo", String(selectedImage + 1));
    else url.searchParams.delete("photo");
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [isOpen, selectedImage]);

  const showPrevious = () => {
    if (images.length > 1) setSelection({ index: previous, direction: "previous" });
  };
  const showNext = () => {
    if (images.length > 1) setSelection({ index: next, direction: "next" });
  };
  const swipe = useHorizontalSwipe(showPrevious, showNext);

  return (
    <section id="photos" className="rounded-2xl">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-bold">Photo Gallery</h2>
        <span className="text-xs text-slate-500">{formatCount(images.length, "photo")}</span>
      </div>
      {!images.length && (
        <p className="text-sm text-slate-500">No additional photos yet.</p>
      )}
      <div
        className={clsx(
          images.length ? "grid" : "hidden",
          "grid-cols-3 md:grid-cols-4 gap-px overflow-hidden rounded-2xl",
        )}
      >
        {images.map((imageUrl, index) => (
          <button
            key={imageUrl}
            type="button"
            onPointerEnter={() => setPreparedImage(imageUrl)}
            onFocus={() => setPreparedImage(imageUrl)}
            onClick={() => {
              setSelection({ index });
              setIsOpen(true);
              dialogRef.current?.showModal();
            }}
            aria-label={`View photo ${index + 1} of ${vehicleName}`}
            className="overflow-hidden focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-500"
          >
            <AuctionPhoto
              sizes="(min-width: 1152px) 272px, (min-width: 768px) 25vw, 33vw"
              src={imageUrl}
              onLoad={(event) => {
                const src =
                  event.currentTarget.currentSrc || event.currentTarget.src;
                setThumbnailSources((current) =>
                  current[imageUrl] === src
                    ? current
                    : { ...current, [imageUrl]: src },
                );
              }}
              alt={`${vehicleName}, photo ${index + 1}`}
              className="transition hover:opacity-80"
            />
          </button>
        ))}
      </div>
      <dialog
        ref={dialogRef}
        onClose={() => {
          setIsOpen(false);
          setPreparedImage(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") {
            event.preventDefault();
            showNext();
          } else if (event.key === "ArrowLeft") {
            event.preventDefault();
            showPrevious();
          }
        }}
        aria-label={`${vehicleName} photos`}
        className="fixed inset-0 m-0 h-dvh w-full max-h-none max-w-none overflow-hidden overscroll-contain bg-transparent p-0 text-white backdrop:bg-black/80"
      >
        <div className="absolute inset-x-3 top-3 z-10 flex items-center justify-between">
          <p
            aria-live="polite"
            aria-atomic="true"
            className="rounded-full bg-slate-950/75 px-3 py-2 text-sm font-medium tabular-nums"
          >
            {selectedImage + 1} of {images.length}
          </p>
          <button
            type="button"
            aria-label="Close"
            onClick={() => dialogRef.current?.close()}
            className={carouselButtonClass}
          >
            <FiX size={26} aria-hidden="true" />
          </button>
        </div>
        {/* Fit the 4:3 frame to the viewport and clip slides at the photo edges. */}
        <div
          data-swipe-area
          data-direction={direction}
          {...swipe}
          className={`${styles.track} mx-auto grid h-full max-w-[calc(100dvh*4/3)] grid-cols-1 touch-pan-y touch-pinch-zoom select-none items-center`}
        >
          {previewImages.map((imageUrl) => (
            <GalleryPreview
              key={imageUrl}
              src={imageUrl}
              thumbnailSrc={thumbnailSources[imageUrl]}
              active={isOpen && imageUrl === images[selectedImage]}
              alt={`${vehicleName}, photo ${selectedImage + 1}`}
            />
          ))}
        </div>
        {images.length > 1 && (
          <CarouselArrows
            previousLabel="Previous"
            nextLabel="Next"
            onPrevious={showPrevious}
            onNext={showNext}
          />
        )}
      </dialog>
    </section>
  );
};

function GalleryPreview({
  src,
  thumbnailSrc,
  active,
  alt,
}: {
  src: string;
  thumbnailSrc?: string;
  active: boolean;
  alt: string;
}) {
  const [status, setStatus] = useState<"loading" | "loaded" | "error">(
    "loading",
  );

  return (
    <div
      className="relative col-start-1 row-start-1"
      aria-hidden={!active}
    >
      {active && status !== "loaded" && thumbnailSrc && (
        <Image
          src={thumbnailSrc}
          alt=""
          fill
          unoptimized
          loading="eager"
          className="object-cover"
        />
      )}
      <AuctionPhoto
        sizes="(min-aspect-ratio: 4/3) calc(100dvh * 4 / 3), 100vw"
        src={src}
        alt={active ? alt : ""}
        loading="eager"
        fetchPriority={active ? "high" : "low"}
        onLoad={() => setStatus("loaded")}
        onError={() => setStatus("error")}
        className={status !== "loaded" ? "opacity-0" : undefined}
      />
      {active && status === "error" && (
        <p
          role="status"
          className="absolute inset-x-0 bottom-0 bg-slate-950/80 p-3 text-center text-sm"
        >
          Full-size photo could not load. Showing thumbnail.
        </p>
      )}
    </div>
  );
}

export default Gallery;
