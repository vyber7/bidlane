"use client";

import type { SellerListing } from "@/domain/listing/listing-codec";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CldImage } from "next-cloudinary";
import AuthorizedUploadButton from "@/app/components/AuthorizedUploadButton";
import { listingSchema, MAX_LISTING_PHOTOS } from "@/domain/schemas/listing";
import { readVehicleRecords } from "@/domain/schemas/vehicle-trust";
import { vehicleDisclosureFields, vehicleField, vehicleFields, vehicleSpecificationFields } from "@/domain/listing/vehicle-details";
import RecordUploads from "@/app/submit-listing/components/RecordUploads";
import { awaitingRetry, uncertainWriteMessage, useClientWrite, type WriteState } from "@/app/hooks/client-write";
import useUnsavedChangesWarning from "@/app/hooks/useUnsavedChangesWarning";
import useListingMedia from "@/app/hooks/useListingMedia";
import UndoNotice from "@/app/components/UndoNotice";
import { reviewLabel } from "@/domain/listing/listing-review-rules";
import type { ReviewStatus } from "@/domain/listing/listing-codec";

/** The PATCH /api/listing/:id success body. */
type CorrectionSaved = { saved: true; reviewStatus: ReviewStatus; reviewRevision: number };

/** What a Correction sent: the form and media it saves, to mark saved once the write settles. */
type SentCorrection = { fields: ReturnType<typeof listingFields>; images: string[]; cover: string | undefined; records: ReturnType<typeof readVehicleRecords> };

const uncertainMessage = uncertainWriteMessage("your changes were saved", "save");

/** The single-line vehicle fields. */
const inputFields = vehicleFields.filter((field) => field.input === "text" || field.input === "number");
const description = vehicleField("description");
const inputClass = "mt-2 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal aria-[invalid=true]:border-rose-600";

/** The media a Listing version was loaded with. */
function loadedMedia(listing: SellerListing) {
  return { photos: [...listing.images], cover: listing.coverImage || listing.images[0], records: readVehicleRecords(listing.vehicleRecords) };
}

function listingFields(form: HTMLFormElement) {
  const fields = new FormData(form);
  fields.delete("cover");
  return Object.fromEntries(fields);
}

export default function ListingEditor({ listing }: { listing: SellerListing }) {
  // The version being edited. A newer one replaces it only when nothing is unsaved.
  const [base, setBase] = useState(listing);
  const media = useListingMedia({ ...loadedMedia(listing), coverMode: "chosen" });
  const { photos: images, cover, records } = media;
  const [correction, write] = useClientWrite<CorrectionSaved>({ failureMessage: "Could not save this listing. Please try again." });
  const saving = correction.status === "sending";
  // An uncertain Correction might have committed. Until a retry settles it, the
  // retry resends exactly what was sent, and no newer Correction is sent unless
  // the seller abandons it.
  const uncertain = awaitingRetry(correction);
  const sent = useRef<SentCorrection | null>(null);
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
  const router = useRouter();
  const dirty = fieldsChanged || cover !== savedMedia.cover ||
    JSON.stringify(images) !== JSON.stringify(savedMedia.images) ||
    JSON.stringify(records) !== JSON.stringify(savedMedia.records);

  const outdated = listing.reviewRevision > revision;
  // An upload in progress is a change not yet in the media, so a newer version waits for it too.
  if (outdated && !dirty && !saving && !uncertain && !media.uploading) {
    const loaded = loadedMedia(listing);
    setBase(listing);
    setRevision(listing.reviewRevision);
    media.reset(loaded);
    setSavedMedia({ images: loaded.photos, cover: loaded.cover, records: loaded.records });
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

  function settle(outcome: WriteState<CorrectionSaved>) {
    if (outcome.status === "rejected") setError(outcome.message);
    if (outcome.status !== "settled" || !sent.current) return;
    const { fields, images: savedImages, cover: savedCover, records: savedRecords } = sent.current;
    setRevision(outcome.result.reviewRevision);
    setSavedReview(outcome.result.reviewStatus);
    // The form may have changed since this Correction was sent; those edits stay unsaved.
    savedFields.current = JSON.stringify(fields);
    setFieldsChanged(!!formRef.current && JSON.stringify(listingFields(formRef.current)) !== savedFields.current);
    setSavedMedia({ images: savedImages, cover: savedCover, records: savedRecords });
    router.refresh();
  }

  /**
   * Abandons the uncertain Correction. The form keeps the seller's edits and
   * saving is open again; the Listing reloads because the abandoned Correction
   * might have committed.
   */
  function abandon() {
    write.discard();
    sent.current = null;
    router.refresh();
  }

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
      if (write.state.status === "sending" || uncertain || media.uploading) return;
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
      sent.current = { fields, images, cover, records };
      settle(await write.send({
        method: "patch", url: `/api/listing/${listing.id}`, key: { field: "correctionKey" },
        body: { revision, data: parsed.data, coverImage: cover },
      }));
    }}>
      <fieldset disabled={saving} className="min-w-0 space-y-5">
        <legend className="sr-only">Listing corrections</legend>
        <div key={`fields-${base.reviewRevision}`} className="grid gap-4 sm:grid-cols-2">
          {inputFields.map((field) => <div key={field.id} className="text-sm font-bold">
            <label htmlFor={`${id}-${field.id}`}>{field.label}</label>
            <input {...fieldProps(field.id)} {...(field.input === "number"
              ? { type: "number", inputMode: "numeric", min: field.min, max: field.max, step: 1 }
              : { type: "text", spellCheck: false, maxLength: field.maxLength })} autoComplete="off" defaultValue={base[field.id] ?? ""} className={inputClass} />
            {fieldError(field.id)}
          </div>)}
          {vehicleSpecificationFields.map(({ id: name, label, options }) => <div key={name} className="text-sm font-bold">
            <label htmlFor={`${id}-${name}`}>{label}</label>
            <select {...fieldProps(name)} autoComplete="off" defaultValue={base[name] || ""} className={inputClass}><option value="">Select…</option>{options.map((option) => <option key={option}>{option}</option>)}</select>
            {fieldError(name)}
          </div>)}
        </div>
        <div key={`description-${base.reviewRevision}`} className="text-sm font-bold">
          <label htmlFor={`${id}-description`}>{description.label}</label>
          <textarea {...fieldProps(description.id)} autoComplete="off" maxLength={description.maxLength} defaultValue={base.description} rows={5} className={inputClass} />
          {fieldError("description")}
        </div>
        {vehicleDisclosureFields.map(({ id: name, label, hint, maxLength }) => <div key={`${name}-${base.reviewRevision}`} className="text-sm font-bold">
          <label htmlFor={`${id}-${name}`}>{label}</label>
          <span id={`${id}-${name}-hint`} className="mt-1 block text-xs font-normal text-slate-600">{hint}</span>
          <textarea {...fieldProps(name)} aria-describedby={fieldErrors[name] ? `${id}-${name}-hint ${errorId(name)}` : `${id}-${name}-hint`} autoComplete="off" maxLength={maxLength} defaultValue={base[name] || ""} rows={3} className={inputClass} />
          {fieldError(name)}
        </div>)}
        <RecordUploads records={records} listingId={listing.id} validationErrors={fieldErrors}
          undoNotice={media.undoNotice?.kind === "record" ? media.undoNotice : null} onUndo={media.undo}
          onUploadingChange={media.uploadingChanged}
          onUpload={(url) => {
            const refusal = media.addRecord(url);
            if (!refusal) clearFieldErrors("vehicleRecords");
            return refusal;
          }}
          onLabelChange={(index, label) => {
            media.editRecordLabel(index, label);
            clearFieldErrors("vehicleRecords");
          }}
          onRemove={(index) => {
            media.removeRecord(index);
            clearFieldErrors("vehicleRecords");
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
              <label className="mt-2 flex items-center gap-2 text-xs"><input type="radio" name="cover" aria-label={`Use photo ${index + 1} as cover`} checked={cover === url} onChange={() => media.makeCover(url)} />Cover</label>
              <button type="button" className="mt-2 rounded text-xs font-bold text-rose-700 underline hover:text-rose-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700" onClick={() => {
                media.removePhoto(index);
                clearFieldErrors("images");
              }}>Remove Photo {index + 1}</button>
            </div>)}
          </div>
          <UndoNotice notice={media.undoNotice?.kind === "photo" ? media.undoNotice : null} onUndo={media.undo} className="mt-3" />
          <AuthorizedUploadButton kind="PHOTO" listingId={listing.id} maxFiles={MAX_LISTING_PHOTOS - images.length} className="mt-3 rounded-lg border border-slate-300 px-4 py-2 text-sm font-bold hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950 disabled:opacity-50" onUploadingChange={media.uploadingChanged} onUpload={(url) => {
            const refusal = media.addPhoto(url);
            if (refusal) setFieldErrors((current) => ({ ...current, images: refusal }));
            else clearFieldErrors("images");
          }}>Add Photos</AuthorizedUploadButton>
        </div>
        {uncertain ? <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" disabled={saving} onClick={async () => settle(await write.retry())} className="rounded-lg bg-slate-950 px-5 py-3 text-sm font-bold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950 disabled:opacity-50">{saving ? "Saving…" : "Retry Same Save"}</button>
          <button type="button" disabled={saving} onClick={abandon} className="rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950 disabled:opacity-50">Discard Unconfirmed Save</button>
        </div>
        : <button type="submit" disabled={media.uploading} aria-describedby={media.uploading ? `${id}-upload-wait` : undefined} className="rounded-lg bg-slate-950 px-5 py-3 text-sm font-bold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950 disabled:opacity-50">{saving ? "Saving…" : "Save & Submit for Review"}</button>}
      </fieldset>
      <p id={`${id}-upload-wait`} role="status" className="mt-4 text-sm font-semibold text-slate-700 empty:mt-0">{media.uploading ? "Uploading… Wait for your uploads to finish before saving." : ""}</p>
      {savedReview && savedIsCurrent && <p role="status" className="mt-4 text-sm font-semibold text-slate-700">Saved. Review status: {reviewLabel({ reviewStatus: savedReview })}. Buyers can&apos;t see this listing until it is approved.</p>}
      {outdated && dirty && <p role="status" className="mt-4 text-sm font-semibold text-slate-700">This listing changed since you started editing. Your unsaved changes are still here but can&apos;t be saved. Copy what you need, then reload the page.</p>}
      {(error || uncertain || fieldErrors[""]) && <p role="alert" className="mt-4 text-sm text-rose-700">{uncertain ? uncertainMessage : error || fieldErrors[""]}</p>}
    </form>
  </details>;
}
