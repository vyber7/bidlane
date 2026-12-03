"use client";

import type { SellerListing } from "@/domain/listing/listing-codec";
import axios from "axios";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CldImage } from "next-cloudinary";
import AuthorizedUploadButton from "@/app/components/AuthorizedUploadButton";
import { listingSchema, MAX_LISTING_PHOTOS } from "@/domain/schemas/listing";
import { MAX_VEHICLE_RECORDS, readVehicleRecords, vehicleRecordSchema } from "@/domain/schemas/vehicle-trust";
import { vehicleDisclosureFields, vehicleSpecificationFields } from "@/domain/listing/vehicle-details";
import RecordUploads from "@/app/submit-listing/components/RecordUploads";
import { getApiErrorMessage } from "@/server/platform/api-error";
import useUnsavedChangesWarning from "@/app/hooks/useUnsavedChangesWarning";
import useUndo from "@/app/hooks/useUndo";
import UndoNotice from "@/app/components/UndoNotice";
import { reviewLabel } from "@/domain/listing/listing-review-rules";
import type { ReviewStatus } from "@/domain/listing/listing-codec";

/** The PATCH /api/listing/:id success body. */
type CorrectionSaved = { saved: true; reviewStatus: ReviewStatus; reviewRevision: number };

const numberFields: ReadonlySet<string> = new Set(["year", "miles", "reservePrice"]);
const textFields = [
  ["make", "Make"], ["model", "Model"], ["year", "Year"], ["miles", "Mileage"],
  ["location", "Location"], ["reservePrice", "Reserve price in USD (optional)"], ["vin", "VIN or chassis number (optional)"],
] as const;
const inputClass = "mt-2 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal aria-[invalid=true]:border-rose-600";

function listingFields(form: HTMLFormElement) {
  const fields = new FormData(form);
  fields.delete("cover");
  return Object.fromEntries(fields);
}

export default function ListingEditor({ listing }: { listing: SellerListing }) {
  // The version being edited. A newer one replaces it only when nothing is unsaved.
  const [base, setBase] = useState(listing);
  const [images, setImages] = useState(listing.images);
  const [cover, setCover] = useState(listing.coverImage || listing.images[0]);
  const [records, setRecords] = useState(() => readVehicleRecords(listing.vehicleRecords));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(listing.reviewRevision);
  const [savedReview, setSavedReview] = useState<ReviewStatus | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [fieldsChanged, setFieldsChanged] = useState(false);
  const [savedMedia, setSavedMedia] = useState({ images, cover, records });
  const savedFields = useRef("");
  const formRef = useRef<HTMLFormElement>(null);
  const focusInvalidField = useRef(false);
  const id = useId();
  const busy = useRef(false);
  const router = useRouter();
  const photoUndo = useUndo();
  // TODO(#111): render the Listing media module in "chosen" cover mode instead of these handlers.
  const recordUndo = useUndo();
  const dirty = fieldsChanged || cover !== savedMedia.cover ||
    JSON.stringify(images) !== JSON.stringify(savedMedia.images) ||
    JSON.stringify(records) !== JSON.stringify(savedMedia.records);

  const outdated = listing.reviewRevision > revision;
  if (outdated && !dirty && !saving) {
    const loadedImages = listing.images;
    const loadedCover = listing.coverImage || listing.images[0];
    const loadedRecords = readVehicleRecords(listing.vehicleRecords);
    setBase(listing);
    setRevision(listing.reviewRevision);
    setImages(loadedImages);
    setCover(loadedCover);
    setRecords(loadedRecords);
    setSavedMedia({ images: loadedImages, cover: loadedCover, records: loadedRecords });
    setSavedReview(null);
    setError("");
    setFieldErrors({});
  }
  // The refreshed Listing may still be the version before the save.
  const savedIsCurrent = listing.reviewRevision < revision ||
    (listing.reviewRevision === revision && listing.reviewStatus === savedReview);

  useEffect(() => {
    if (formRef.current) savedFields.current = JSON.stringify(listingFields(formRef.current));
  }, [base]);

  useEffect(() => {
    if (focusInvalidField.current) {
      focusInvalidField.current = false;
      formRef.current?.querySelector<HTMLElement>("[aria-invalid=true], [data-listing-error]")?.focus();
    }
  }, [fieldErrors]);

  useUnsavedChangesWarning(dirty);

  const errorId = (name: string) => `${id}-${name}-error`;
  const fieldProps = (name: string) => ({
    id: `${id}-${name}`,
    name,
    "aria-invalid": !!fieldErrors[name],
    "aria-describedby": fieldErrors[name] ? errorId(name) : undefined,
  });
  const fieldError = (name: string) => fieldErrors[name] && (
    <span id={errorId(name)} role="alert" className="mt-1 block text-sm font-normal text-rose-700">{fieldErrors[name]}</span>
  );

  function clearFieldErrors(name: string) {
    setFieldErrors((current) => {
      const errors = Object.entries(current);
      const remaining = errors.filter(([field]) => field !== name && !field.startsWith(`${name}.`));
      return remaining.length === errors.length ? current : Object.fromEntries(remaining);
    });
  }

  return <details className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
    <summary id="edit-listing" className="cursor-pointer text-lg font-bold">Edit Listing & Submit for Review</summary>
    <p className="mt-3 text-sm leading-6 text-slate-600">Save all corrections together. Any change returns this listing to review and hides it from buyers until approved again. Photos and details cannot be changed after bidding opens.</p>
    <form ref={formRef} className="mt-5" noValidate onChange={(event) => {
      setFieldsChanged(JSON.stringify(listingFields(event.currentTarget)) !== savedFields.current);
      const field = event.target;
      if ((field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) && field.name) {
        clearFieldErrors(field.name);
      }
    }} onSubmit={async (event) => {
      event.preventDefault();
      if (busy.current) return;
      const fields = listingFields(event.currentTarget);
      const parsed = listingSchema.safeParse({ ...fields, images, vehicleRecords: records });
      setError(""); setSavedReview(null);
      if (!parsed.success) {
        const errors: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          const name = issue.path[0] === "images" ? "images" : issue.path.join(".");
          errors[name] ??= issue.message;
        }
        focusInvalidField.current = true;
        setFieldErrors(errors);
        return;
      }
      setFieldErrors({});
      busy.current = true; setSaving(true);
      try {
        const { data: saved } = await axios.patch<CorrectionSaved>(`/api/listing/${listing.id}`, { revision, data: parsed.data, coverImage: cover });
        setRevision(saved.reviewRevision);
        setSavedReview(saved.reviewStatus);
        savedFields.current = JSON.stringify(fields);
        setFieldsChanged(false);
        setSavedMedia({ images, cover, records });
        router.refresh();
      } catch (error) { setError(getApiErrorMessage(error, "Could not save this listing. Please try again.")); }
      finally { busy.current = false; setSaving(false); }
    }}>
      <fieldset disabled={saving} className="min-w-0 space-y-5">
        <legend className="sr-only">Listing corrections</legend>
        <div key={`fields-${base.reviewRevision}`} className="grid gap-4 sm:grid-cols-2">
          {textFields.map(([name, label]) => <div key={name} className="text-sm font-bold">
            <label htmlFor={`${id}-${name}`}>{label}</label>
            <input {...fieldProps(name)} type={numberFields.has(name) ? "number" : "text"} inputMode={numberFields.has(name) ? "numeric" : undefined} autoComplete="off" spellCheck={numberFields.has(name) ? undefined : false} step="1" defaultValue={base[name] ?? ""} className={inputClass} />
            {fieldError(name)}
          </div>)}
          {vehicleSpecificationFields.map(({ id: name, label, options }) => <div key={name} className="text-sm font-bold">
            <label htmlFor={`${id}-${name}`}>{label}</label>
            <select {...fieldProps(name)} autoComplete="off" defaultValue={base[name] || ""} className={inputClass}><option value="">Select…</option>{options.map((option) => <option key={option}>{option}</option>)}</select>
            {fieldError(name)}
          </div>)}
        </div>
        <div key={`description-${base.reviewRevision}`} className="text-sm font-bold">
          <label htmlFor={`${id}-description`}>Description</label>
          <textarea {...fieldProps("description")} autoComplete="off" defaultValue={base.description} rows={5} className={inputClass} />
          {fieldError("description")}
        </div>
        {vehicleDisclosureFields.map(({ id: name, label, hint }) => <div key={`${name}-${base.reviewRevision}`} className="text-sm font-bold">
          <label htmlFor={`${id}-${name}`}>{label}</label>
          <span id={`${id}-${name}-hint`} className="mt-1 block text-xs font-normal text-slate-600">{hint}</span>
          <textarea {...fieldProps(name)} aria-describedby={fieldErrors[name] ? `${id}-${name}-hint ${errorId(name)}` : `${id}-${name}-hint`} autoComplete="off" maxLength={4000} defaultValue={base[name] || ""} rows={3} className={inputClass} />
          {fieldError(name)}
        </div>)}
        <RecordUploads records={records} listingId={listing.id} validationErrors={fieldErrors}
          undoNotice={recordUndo.notice} onUndo={recordUndo.undo}
          onUpload={(url) => {
            recordUndo.dismiss();
            const record = { label: `Vehicle record ${records.length + 1}`, url };
            if (!vehicleRecordSchema.safeParse(record).success) return "Upload a PDF, JPG, PNG, or WebP record.";
            setRecords((current) => [...current, record].slice(0, MAX_VEHICLE_RECORDS));
            clearFieldErrors("vehicleRecords");
            return null;
          }}
          onLabelChange={(index, label) => {
            setRecords((current) => current.map((item, i) => i === index ? { ...item, label } : item));
            clearFieldErrors("vehicleRecords");
          }}
          onRemove={(index) => {
            const previous = records;
            const record = records[index];
            setRecords(records.filter((_, i) => i !== index));
            clearFieldErrors("vehicleRecords");
            recordUndo.offer(`${record.label || `Record ${index + 1}`} removed.`, () => setRecords(previous));
          }} />
        <div
          data-listing-error={fieldErrors.images ? "" : undefined}
          tabIndex={fieldErrors.images ? -1 : undefined}
          aria-describedby={fieldErrors.images ? errorId("images") : undefined}
        >
          <h3 className="text-sm font-bold">Photos ({images.length}/{MAX_LISTING_PHOTOS})</h3>
          <p className="mt-1 text-xs text-slate-600">Choose a cover photo or remove photos before saving.</p>
          {fieldError("images")}
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {images.map((url, index) => <div key={`${url}-${index}`} className="rounded-lg border bg-white p-2">
              <CldImage src={url} alt={`Listing photo ${index + 1}`} width={240} height={160} crop="fill" className="aspect-[3/2] w-full rounded object-cover" />
              <label className="mt-2 flex items-center gap-2 text-xs"><input type="radio" name="cover" aria-label={`Use photo ${index + 1} as cover`} checked={cover === url} onChange={() => setCover(url)} />Cover</label>
              <button type="button" className="mt-2 rounded text-xs font-bold text-rose-700 underline hover:text-rose-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700" onClick={() => {
                const previousImages = images;
                const previousCover = cover;
                const next = images.filter((_, i) => i !== index);
                setImages(next);
                if (cover === url) setCover(next[0]);
                clearFieldErrors("images");
                photoUndo.offer(`Photo ${index + 1} removed.`, () => {
                  setImages(previousImages);
                  setCover(previousCover);
                });
              }}>Remove Photo {index + 1}</button>
            </div>)}
          </div>
          <UndoNotice notice={photoUndo.notice} onUndo={photoUndo.undo} className="mt-3" />
          <AuthorizedUploadButton kind="PHOTO" listingId={listing.id} maxFiles={MAX_LISTING_PHOTOS - images.length} className="mt-3 rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950 disabled:opacity-50" onUpload={(url) => {
            photoUndo.dismiss();
            setImages((previous) => previous.includes(url) ? previous : [...previous, url].slice(0, MAX_LISTING_PHOTOS));
            setCover((previous) => previous || url);
            clearFieldErrors("images");
          }}>Add Photos</AuthorizedUploadButton>
        </div>
        <button type="submit" className="rounded-lg bg-slate-950 px-5 py-3 text-sm font-bold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950 disabled:opacity-50">{saving ? "Saving…" : "Save & Submit for Review"}</button>
      </fieldset>
      {savedReview && savedIsCurrent && <p role="status" className="mt-4 text-sm font-semibold text-slate-700">Saved. Review status: {reviewLabel({ reviewStatus: savedReview })}. Buyers can&apos;t see this listing until it is approved.</p>}
      {outdated && dirty && <p role="status" className="mt-4 text-sm font-semibold text-slate-700">This listing changed since you started editing. Your unsaved changes are still here but can&apos;t be saved. Copy what you need, then reload the page.</p>}
      {(error || fieldErrors[""]) && <p role="alert" className="mt-4 text-sm text-rose-700">{error || fieldErrors[""]}</p>}
    </form>
  </details>;
}
