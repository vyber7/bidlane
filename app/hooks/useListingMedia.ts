"use client";

import { useCallback, useRef, useState } from "react";
import { MAX_LISTING_PHOTOS } from "@/domain/schemas/listing";
import { MAX_VEHICLE_RECORDS, vehicleRecordSchema, type VehicleRecord } from "@/domain/schemas/vehicle-trust";
import useUndo from "@/app/hooks/useUndo";

/**
 * "first": the first photo is always the cover (the Draft form).
 * "chosen": the cover is a separate choice that falls back to the first remaining photo (a Correction).
 */
export type CoverMode = "first" | "chosen";

export type ListingMedia = { photos: string[]; cover: string | undefined; records: VehicleRecord[] };

/** What an undo offer restores, so each layout can show the notice beside the media it concerns. */
export type MediaUndoNotice = { message: string; id: number; kind: "photo" | "record" };

function coverFor(mode: CoverMode, photos: string[], chosen: string | undefined) {
  if (mode === "first" || !chosen || !photos.includes(chosen)) return photos[0];
  return chosen;
}

function insertAt<T>(items: T[], index: number, item: T) {
  return [...items.slice(0, index), item, ...items.slice(index)];
}

/**
 * Owns a Listing's photos, cover, vehicle records, the pending undo and whether an upload is in progress.
 * Every action applies to the media as it is when the action runs, never to a copy captured earlier,
 * and every change other than undo itself cancels the pending undo.
 */
export default function useListingMedia({ photos, cover, records, coverMode }: {
  photos: string[];
  cover?: string;
  records: VehicleRecord[];
  coverMode: CoverMode;
}) {
  const [media, setMedia] = useState<ListingMedia>(() => ({ photos, records, cover: coverFor(coverMode, photos, cover) }));
  // The media as it is now, ahead of the next render, so back-to-back actions never see a stale copy.
  const latest = useRef(media);
  const [undoKind, setUndoKind] = useState<MediaUndoNotice["kind"]>("photo");
  const [activeUploads, setActiveUploads] = useState(0);
  const pendingUndo = useUndo();
  const { dismiss, offer } = pendingUndo;

  const apply = useCallback((next: (now: ListingMedia) => ListingMedia) => {
    latest.current = next(latest.current);
    setMedia(latest.current);
  }, []);

  const change = useCallback((next: (now: ListingMedia) => ListingMedia) => {
    dismiss();
    apply(next);
  }, [dismiss, apply]);

  const offerUndo = useCallback((kind: MediaUndoNotice["kind"], message: string, restore: (now: ListingMedia) => ListingMedia) => {
    setUndoKind(kind);
    offer(message, () => apply(restore));
  }, [offer, apply]);

  /** Adds an uploaded photo. Returns why it was refused, if it was. */
  const addPhoto = useCallback((url: string): string | null => {
    let refusal: string | null = null;
    change((now) => {
      if (now.photos.includes(url)) return now;
      if (now.photos.length >= MAX_LISTING_PHOTOS) {
        refusal = `You can add up to ${MAX_LISTING_PHOTOS} photos.`;
        return now;
      }
      const nextPhotos = [...now.photos, url];
      return { ...now, photos: nextPhotos, cover: coverFor(coverMode, nextPhotos, now.cover) };
    });
    return refusal;
  }, [change, coverMode]);

  /** Adds an uploaded vehicle record after the records as they are now. Returns why it was refused, if it was. */
  const addRecord = useCallback((url: string): string | null => {
    let refusal: string | null = null;
    change((now) => {
      if (now.records.length >= MAX_VEHICLE_RECORDS) {
        refusal = `You can add up to ${MAX_VEHICLE_RECORDS} vehicle records.`;
        return now;
      }
      const record = { label: `Vehicle record ${now.records.length + 1}`, url };
      if (!vehicleRecordSchema.safeParse(record).success) {
        refusal = "Upload a PDF, JPG, PNG, or WebP record.";
        return now;
      }
      return { ...now, records: [...now.records, record] };
    });
    return refusal;
  }, [change]);

  const removePhoto = useCallback((index: number) => {
    const url = latest.current.photos[index];
    if (url === undefined) return;
    const wasCover = latest.current.cover === url;
    change((now) => {
      const nextPhotos = now.photos.filter((photo) => photo !== url);
      return { ...now, photos: nextPhotos, cover: coverFor(coverMode, nextPhotos, now.cover) };
    });
    offerUndo("photo", `Photo ${index + 1} removed.`, (now) => {
      if (now.photos.includes(url)) return now;
      const restored = insertAt(now.photos, Math.min(index, now.photos.length), url);
      return { ...now, photos: restored, cover: coverFor(coverMode, restored, wasCover ? url : now.cover) };
    });
  }, [change, offerUndo, coverMode]);

  const movePhotoEarlier = useCallback((index: number) => {
    change((now) => {
      if (index < 1 || index >= now.photos.length) return now;
      const nextPhotos = [...now.photos];
      [nextPhotos[index - 1], nextPhotos[index]] = [nextPhotos[index], nextPhotos[index - 1]];
      return { ...now, photos: nextPhotos, cover: coverFor(coverMode, nextPhotos, now.cover) };
    });
  }, [change, coverMode]);

  /** In "first" mode the cover moves to the front; in "chosen" mode it is chosen where it stands. */
  const makeCover = useCallback((url: string) => {
    change((now) => {
      if (!now.photos.includes(url)) return now;
      if (coverMode === "chosen") return { ...now, cover: url };
      const nextPhotos = [url, ...now.photos.filter((photo) => photo !== url)];
      return { ...now, photos: nextPhotos, cover: url };
    });
  }, [change, coverMode]);

  const editRecordLabel = useCallback((index: number, label: string) => {
    change((now) => ({ ...now, records: now.records.map((record, i) => i === index ? { ...record, label } : record) }));
  }, [change]);

  const removeRecord = useCallback((index: number) => {
    const record = latest.current.records[index];
    if (!record) return;
    change((now) => ({ ...now, records: now.records.filter((item) => item !== record) }));
    offerUndo("record", `${record.label || `Record ${index + 1}`} removed.`, (now) => now.records.includes(record)
      ? now
      : { ...now, records: insertAt(now.records, Math.min(index, now.records.length), record) });
  }, [change, offerUndo]);

  /** Replaces the media with a newly loaded version, such as the Listing's newer revision version after a save, and ends any pending undo. */
  const reset = useCallback((loaded: { photos: string[]; cover?: string; records: VehicleRecord[] }) => {
    dismiss();
    apply(() => ({ photos: loaded.photos, records: loaded.records, cover: coverFor(coverMode, loaded.photos, loaded.cover) }));
  }, [dismiss, apply, coverMode]);

  /** Wire to each upload button's "uploading changed" callback. */
  const uploadingChanged = useCallback((uploading: boolean) => {
    setActiveUploads((count) => Math.max(0, count + (uploading ? 1 : -1)));
  }, []);

  const undoNotice: MediaUndoNotice | null = pendingUndo.notice && { ...pendingUndo.notice, kind: undoKind };

  return {
    ...media,
    uploading: activeUploads > 0,
    undoNotice,
    undo: pendingUndo.undo,
    addPhoto, addRecord, removePhoto, movePhotoEarlier, makeCover, editRecordLabel, removeRecord, uploadingChanged, reset,
  };
}

export type ListingMediaControls = ReturnType<typeof useListingMedia>;
