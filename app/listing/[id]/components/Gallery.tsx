"use client";

import { getApiErrorMessage } from "@/server/platform/api-error";

import { CldImage } from "next-cloudinary";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import AuthorizedUploadButton from "@/app/components/AuthorizedUploadButton";
import Image from "next/image";
import axios from "axios";
import toast from "react-hot-toast";
import clsx from "clsx";
import { logger } from "@/server/platform/logger";
import { MAX_LISTING_PHOTOS } from "@/domain/schemas/listing";
import { formatCount } from "@/domain/utils/format";

interface GalleryProps {
  listingId: string;
  owner?: boolean;
  vehicleName?: string;
  initialImages: readonly string[];
}

const previewOptions = {
  width: 1400,
  height: 1000,
  crop: "limit",
  sizes: "(min-width: 1024px) 992px, calc(100vw - 64px)",
} as const;

const dialogButtonClass = "rounded-lg px-4 py-2 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 aria-disabled:cursor-default aria-disabled:opacity-30 aria-disabled:hover:bg-transparent";

const Gallery: React.FC<GalleryProps> = ({
  listingId,
  owner,
  vehicleName = "Vehicle",
  initialImages,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [thumbnailSources, setThumbnailSources] = useState<
    Record<string, string>
  >({});
  const requestedPhoto = Number(useSearchParams()?.get("photo"));
  const linkedPhoto = Number.isInteger(requestedPhoto) && requestedPhoto >= 1 && requestedPhoto <= initialImages.length ? requestedPhoto - 1 : null;
  const [isOpen, setIsOpen] = useState(linkedPhoto !== null);
  const [preparedImage, setPreparedImage] = useState<string | null>(null);
  const [selectedImage, setSelectedImage] = useState(linkedPhoto ?? 0);
  const [uploadedImages, setUploadedImages] = useState<string[]>([]);
  const images = Array.from(new Set([...initialImages, ...uploadedImages]));
  const previewImages = isOpen
    ? images.slice(Math.max(0, selectedImage - 1), selectedImage + 2)
    : images.filter((image) => image === preparedImage);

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

  const showPrevious = () => setSelectedImage((i) => Math.max(0, i - 1));
  const showNext = () => setSelectedImage((i) => (i < images.length - 1 ? i + 1 : i));

  const handleUpload = (imageUrl: string) => {
    return axios
      .post(`/api/listing/${listingId}/photos`, { imageUrl })
      .then(() => {
        setUploadedImages((current) =>
          Array.from(new Set([...current, imageUrl])),
        );
        toast.success("Image uploaded successfully!");
      })
      .catch((error: unknown) => {
        logger.error("gallery.image_save_failed", error, { listingId });
        toast.error(
          getApiErrorMessage(
            error,
            "The image could not be saved to this listing.",
          ),
        );
      });
  };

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
              setSelectedImage(index);
              setIsOpen(true);
              dialogRef.current?.showModal();
            }}
            aria-label={`View photo ${index + 1} of ${vehicleName}`}
            className="overflow-hidden focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-500"
          >
            <CldImage
              width={160}
              height={110}
              crop="fill"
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
              className="h-20 w-full object-cover transition hover:opacity-80 sm:h-24"
            />
          </button>
        ))}
      </div>
      {owner && images.length < MAX_LISTING_PHOTOS && (
        <AuthorizedUploadButton
          kind="PHOTO" listingId={listingId}
          maxFiles={MAX_LISTING_PHOTOS - images.length}
          onUpload={handleUpload}
          className={clsx(
            images.length ? "mt-4" : "",
            "rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50",
          )}
        >
          Add Images
        </AuthorizedUploadButton>
      )}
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
        className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-5xl overflow-y-auto overscroll-contain rounded-2xl bg-slate-950 p-4 text-white backdrop:bg-black/80"
      >
        <div className="mb-4 flex items-center justify-between gap-4">
          <p aria-live="polite" aria-atomic="true" className="text-sm tabular-nums">
            Photo {selectedImage + 1} of {images.length}
          </p>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className={dialogButtonClass}
          >
            Close <span aria-hidden="true">×</span>
          </button>
        </div>
        <div className="relative h-[min(70dvh,700px)]">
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
        <div className="mt-4 flex justify-between">
          <button
            type="button"
            aria-disabled={selectedImage === 0}
            onClick={showPrevious}
            className={dialogButtonClass}
          >
            <span aria-hidden="true">←</span> Previous
          </button>
          <button
            type="button"
            aria-disabled={selectedImage >= images.length - 1}
            onClick={showNext}
            className={dialogButtonClass}
          >
            Next <span aria-hidden="true">→</span>
          </button>
        </div>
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
      className={active ? "absolute inset-0" : "hidden"}
      aria-hidden={!active}
    >
      {active && status !== "loaded" && thumbnailSrc && (
        <Image
          src={thumbnailSrc}
          alt=""
          width={160}
          height={110}
          unoptimized
          loading="eager"
          className="absolute inset-0 h-full w-full object-contain"
        />
      )}
      <CldImage
        {...previewOptions}
        src={src}
        alt={active ? alt : ""}
        loading="eager"
        fetchPriority={active ? "high" : "low"}
        onLoad={() => setStatus("loaded")}
        onError={() => setStatus("error")}
        className={clsx(
          "absolute inset-0 h-full w-full object-contain",
          status !== "loaded" && "opacity-0",
        )}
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
