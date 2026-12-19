"use client";


import { useForm, useWatch } from "react-hook-form";
import toast from "react-hot-toast";
import { useEffect, useId, useRef, useState } from "react";
import AuctionPhoto from "@/app/components/AuctionPhoto";
import AuthorizedUploadButton from "@/app/components/AuthorizedUploadButton";
import { useRouter } from "next/navigation";
import { listingSchema, MAX_LISTING_PHOTOS } from "@/domain/schemas/listing";
import { MAX_UPLOAD_SIZE_LABEL } from "@/domain/uploads/upload-policy";
import { formatAmount, formatPrice } from "@/domain/utils/format";
import { validationMessage } from "@/domain/schemas/common";
import type { ListingDetailsFormValues } from "@/domain/types/forms";
import { vehicleDisclosureFields, vehicleField, vehicleFields, vehicleSpecificationFields } from "@/domain/listing/vehicle-details";
import RecordUploads from "./RecordUploads";
import VehicleRecords from "@/app/components/VehicleRecords";
import useListingDraft from "./useListingDraft";
import { submissionSteps as steps } from "@/domain/listing/submission-steps";
import { listingTitle } from "@/domain/listing/listing-display";
import PhotoChecklist from "./PhotoChecklist";
import { initialListingDetails, type DraftPayload, type ListingDraftDTO } from "@/domain/schemas/listing-draft";
import VehicleHistory from "@/app/components/VehicleHistory";
import useListingMedia from "@/app/hooks/useListingMedia";
import UndoNotice from "@/app/components/UndoNotice";
import type { ContactStep } from "@/domain/account/marketplace-registration";

const arrow = (glyph: "←" | "→") => <span aria-hidden="true">{glyph}</span>;

/** The single-line vehicle fields on the Details step. */
const inputFields = vehicleFields.filter((field) => field.input === "text" || field.input === "number");
const description = vehicleField("description");

type SellerStep = ContactStep | "seller-agreement";
const allSellerSteps: readonly SellerStep[] = ["legal-name", "phone", "seller-agreement"];
const stepGuidance: Record<SellerStep, string> = {
  "legal-name": "provide your full legal name privately",
  phone: "confirm your mobile number by SMS",
  "seller-agreement": "accept the seller agreement",
};
const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950";
const primary = `rounded-lg bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-700 ${focusRing} disabled:cursor-not-allowed disabled:opacity-50`;
const secondary = `rounded-lg border border-slate-300 px-4 py-3 text-sm font-semibold hover:bg-slate-50 ${focusRing} disabled:opacity-50`;

export default function SubmitForm({ initialDraft, emailVerified = false, missingSteps = allSellerSteps, registrationRequired = true, restricted = false, mediaSkipped = false }: {
  restricted?: boolean;
  mediaSkipped?: boolean;
  initialDraft?: ListingDraftDTO;
  emailVerified?: boolean;
  registrationRequired?: boolean;
  /** The steps the seller's registration still needs. */
  missingSteps?: readonly SellerStep[];
}) {
  const [step, setStep] = useState(initialDraft?.payload.step === 3 && !initialDraft.payload.images.length ? 2 : initialDraft?.payload.step ?? 0);
  const media = useListingMedia({ photos: initialDraft?.payload.images ?? [], records: initialDraft?.payload.vehicleRecords ?? [], coverMode: "first" });
  const { photos: images, records } = media;
  const [details, setDetails] = useState<ListingDetailsFormValues>(initialDraft?.payload.details ?? initialListingDetails);
  const [photoChecklist, setPhotoChecklist] = useState<DraftPayload["photoChecklist"]>(initialDraft?.payload.photoChecklist ?? []);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"exit" | "submit" | null>(null);
  const isLoading = busy !== null;
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const router = useRouter();
  const { register, getValues, trigger, control, formState: { errors } } = useForm<ListingDetailsFormValues>({
    defaultValues: initialDraft?.payload.details ?? initialListingDetails,
    mode: "onChange",
  });
  const watched = useWatch({ control });
  const payload: DraftPayload = { details: { ...initialListingDetails, ...watched }, images, vehicleRecords: records, photoChecklist, step };
  // Autosave and every save wait until the upload batch has finished, so no uploaded file is left out.
  const draft = useListingDraft(payload, initialDraft, isLoading || media.uploading);
  const saveDisabled = isLoading || media.uploading || draft.saving || draft.submissionUncertain || draft.status === "conflict";
  const uploadReasonId = useId();
  const waitForUpload = media.uploading ? { "aria-describedby": uploadReasonId } : {};
  const snapshot = (): DraftPayload => ({ ...payload, details: getValues() });

  async function saveDraft(exit?: "listings" | "registration") {
    if (saveDisabled) return;
    if (exit) setBusy("exit");
    try {
      const { id } = await draft.save(snapshot());
      if (exit) {
        const query = new URLSearchParams({ draft: id });
        if (mediaSkipped) query.set("mediaSkipped", "1");
        router.push(exit === "registration" ? `/account/profile?${query}#register-to-sell` : "/account/listings");
        router.refresh();
      }
    } catch { setBusy(null); /* The draft banner keeps the failure visible. */ }
  }
  useEffect(() => { heading.current?.focus(); }, [step]);
  const changeStep = (next: number) => { setError(""); setStep(next); };

  const remaining = [
    ...(!emailVerified ? ["verify your email"] : []),
    ...missingSteps.map((step) => stepGuidance[step]),
  ];
  const blocked = restricted || !emailVerified || (registrationRequired && remaining.length > 0);

  async function submitListing() {
    if ((!draft.submissionUncertain && blocked) || submitting.current || media.uploading) return;
    const next = snapshot();
    if (!draft.submissionUncertain) {
      const validationError = validationMessage(listingSchema, { ...next.details, images: next.images, vehicleRecords: next.vehicleRecords });
      if (validationError !== true) { setError(validationError); return; }
    }
    submitting.current = true;
    setBusy("submit");
    setError("");
    try {
      const listingId = await draft.submit(next);
      toast.success("Listing submitted for admin review!");
      router.push(`/listing/${listingId}`);
      router.refresh();
    } catch {
      submitting.current = false;
      setBusy(null);
    }
  }

  const title = listingTitle(details);
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-8">
      <div className="mb-6 rounded-xl border border-slate-200 bg-stone-50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="status" className="text-sm font-semibold text-slate-700">{draft.saving ? "Saving Draft…" : draft.dirty ? "Unsaved changes" : draft.status === "saved" ? "Draft saved" : "Private listing draft"}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={saveDisabled} {...waitForUpload} onClick={() => void saveDraft()} className={secondary}>Save Draft</button>
            <button type="button" disabled={saveDisabled} {...waitForUpload} onClick={() => void saveDraft("listings")} className={secondary}>Save & Exit</button>
          </div>
        </div>
        <p id={uploadReasonId} role="status" className="mt-2 text-sm font-semibold text-amber-900 empty:mt-0">{media.uploading ? "Uploading… Wait for your uploads to finish before saving, registering or submitting." : ""}</p>
        <p className="mt-2 text-xs leading-5 text-slate-500">Changes save automatically. Wait for “Draft saved” before leaving, or use Save & exit. Drafts aren’t listed publicly; find them in Account → Listings.</p>
        {draft.submissionUncertain && (
          <div className="mt-3">
            <p className="mb-2 text-sm text-slate-700">Retry Submission to recover the Listing for the version you already reviewed. Draft saving is paused until the outcome is known.</p>
            <button type="button" disabled={isLoading || media.uploading} {...waitForUpload} onClick={submitListing} className={primary}>Retry Submission</button>
          </div>
        )}
        {draft.message && <p role="alert" className="mt-3 text-sm text-rose-700">{draft.message}</p>}
        {draft.registrationRefused && !remaining.length && (
          <button type="button" disabled={saveDisabled} {...waitForUpload} onClick={() => void saveDraft("registration")} className={secondary}>Review Profile</button>
        )}
        {draft.status === "conflict" && <button type="button" onClick={() => window.location.reload()} className="mt-2 text-sm font-bold underline">Reload Saved Draft</button>}
      </div>
      <fieldset disabled={isLoading} className="min-w-0">
      <legend className="sr-only">Vehicle listing draft</legend>
      <ol aria-label="Submission progress" className="mb-8 grid grid-cols-4 gap-2">
        {steps.map(({ label }, index) => <li key={label} aria-current={step === index ? "step" : undefined} className={`border-t-4 pt-3 text-xs sm:text-sm ${step === index ? "border-amber-500 font-bold text-slate-900" : "border-slate-200 text-slate-500"}`}><span className="block text-xs">Step {index + 1}</span>{label}</li>)}
      </ol>
      <h2 ref={heading} tabIndex={-1} className="mb-2 text-xl font-bold outline-none">{steps[step].title}</h2>
      {remaining.length > 0 && <div className="my-4 flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 p-4">
        <p className="min-w-48 flex-1 text-sm leading-6 text-slate-700">
          {registrationRequired ? "Before submitting" : "To register to sell"}, {new Intl.ListFormat("en").format(remaining)}.{" "}
          {restricted ? "Registration cannot lift a selling restriction." : "You can keep working privately or save and return here after registration."}
        </p>
        <button type="button" disabled={saveDisabled} {...waitForUpload} onClick={() => void saveDraft("registration")} className={secondary}>Register to Sell</button>
      </div>}
      <p className="mb-6 text-sm leading-6 text-slate-500">{step === 0 ? "Tell buyers about your vehicle. All details are required except the VIN and reserve price. You can edit everything before submitting." : step === 1 ? "Help buyers understand what they’re bidding on. Share what you know and be explicit about anything unknown." : step === 2 ? `Add up to ${MAX_LISTING_PHOTOS} photos. The first photo will be your cover image.` : "Review your listing below. Submit when everything looks right."}</p>
      {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <form hidden={step > 1} noValidate onSubmit={async (event) => {
        event.preventDefault();
        const activeFields: (keyof ListingDetailsFormValues)[] = step === 0
          ? [...inputFields.map(({ id }) => id), ...vehicleSpecificationFields.map(({ id }) => id), description.id]
          : vehicleDisclosureFields.map(({ id }) => id);
        if (!await trigger(activeFields, { shouldFocus: true })) return;
        setDetails(getValues());
        changeStep(step + 1);
      }}>
        <fieldset hidden={step !== 0} className="min-w-0">
          <legend className="sr-only">Vehicle specifications</legend>
          <div className="grid gap-5 sm:grid-cols-2">
            {inputFields.map((field) => (
              <div key={field.id}>
                <label htmlFor={field.id} className="mb-2 block text-sm font-semibold">{field.label}</label>
                <input id={field.id} {...(field.input === "number"
                  ? { type: "number", inputMode: "numeric", min: field.min, max: field.max, step: 1 }
                  : { type: "text", spellCheck: false, maxLength: field.maxLength, placeholder: field.placeholder })} autoComplete="off" aria-invalid={!!errors[field.id]} aria-describedby={errors[field.id] ? `${field.id}-error` : undefined}
                  {...register(field.id, { validate: (value) => validationMessage(listingSchema.shape[field.id], value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-slate-500 focus:ring-slate-500 sm:text-sm" />
                {errors[field.id] && <p id={`${field.id}-error`} role="alert" className="mt-1 text-sm text-red-600">{errors[field.id]?.message}</p>}
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">Leave the reserve blank to list without a minimum sale price. VINs and chassis numbers are seller-reported; format checks do not verify ownership or vehicle history.</p>
          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            {vehicleSpecificationFields.map(({ id, label, options }) => (
              <div key={id}>
                <label htmlFor={id} className="mb-2 block text-sm font-semibold">{label}</label>
                <select id={id} {...register(id, { validate: (value) => validationMessage(listingSchema.shape[id], value) })} aria-invalid={!!errors[id]} aria-describedby={errors[id] ? `${id}-error` : "specification-hint"} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-base focus:border-slate-500 focus:ring-slate-500 sm:text-sm">
                  <option value="">Select {label.toLowerCase()}…</option>
                  {options.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
                {errors[id] && <p id={`${id}-error`} role="alert" className="mt-1 text-sm text-red-600">{errors[id]?.message}</p>}
              </div>
            ))}
          </div>
          <p id="specification-hint" className="mt-3 text-xs leading-5 text-slate-500">Choose “Unknown” if you’re unsure. For title status, check the current ownership document.</p>
          <label htmlFor="description" className="mb-2 mt-6 block text-sm font-semibold">{description.label}</label>
          <p id="description-hint" className="mb-3 text-xs leading-5 text-slate-500">Share what makes this vehicle special, its ownership story, and why you’re selling it. You’ll add history and condition details next.</p>
          <textarea id="description" rows={5} maxLength={description.maxLength} placeholder="e.g. Two owners, garaged since new, recent major service…" {...register("description", { validate: (value) => validationMessage(listingSchema.shape.description, value) })} aria-invalid={!!errors.description} aria-describedby={errors.description ? "description-hint description-error" : "description-hint"} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-slate-500 focus:ring-slate-500 sm:text-sm" />
          {errors.description && <p id="description-error" role="alert" className="text-sm text-red-600">{errors.description.message}</p>}
        </fieldset>
        <fieldset hidden={step !== 1} className="min-w-0 space-y-6">
          <legend className="sr-only">Seller disclosures</legend>
          {vehicleDisclosureFields.map(({ id, label, hint, placeholder, maxLength }) => (
            <div key={id}>
              <label htmlFor={id} className="mb-2 block text-sm font-semibold">{label}</label>
              <p id={`${id}-hint`} className="mb-3 text-xs leading-5 text-slate-500">{hint}</p>
              <textarea id={id} rows={4} maxLength={maxLength} placeholder={placeholder} {...register(id, {
                validate: (value) => validationMessage(listingSchema.shape[id], value),
              })} aria-invalid={!!errors[id]} aria-describedby={`${id}-hint${errors[id] ? ` ${id}-error` : ""}`} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-slate-500 focus:ring-slate-500 sm:text-sm" />
              {errors[id] && <p id={`${id}-error`} role="alert" className="mt-1 text-sm text-red-600">{errors[id]?.message}</p>}
            </div>
          ))}
        </fieldset>
        <div className="mt-6 flex flex-wrap justify-between gap-3">
          {step === 1 && <button type="button" onClick={() => changeStep(0)} className={secondary}>{arrow("←")} Edit Vehicle Details</button>}
          <button type="submit" className={`${primary} ml-auto`}>{step === 0 ? "Continue to Condition" : "Continue to Photos"} {arrow("→")}</button>
        </div>
      </form>
      {step === 2 && <>
        <PhotoChecklist checked={photoChecklist} onChange={setPhotoChecklist} />
        <div className="mb-5 rounded-xl border-2 border-dashed border-slate-200 p-6 text-center">
          <p className="mb-3 text-sm text-slate-600">Include exterior, interior, and detail shots.</p>
          <AuthorizedUploadButton kind="PHOTO" maxFiles={MAX_LISTING_PHOTOS - images.length} className={secondary} onUploadingChange={media.uploadingChanged} onUpload={(url) => {
            setError(media.addPhoto(url) ?? "");
          }}>{images.length ? "Add More Photos" : "Add Photos"}</AuthorizedUploadButton>
          <p aria-live="polite" className="mt-3 text-xs tabular-nums text-slate-500">{images.length} / {MAX_LISTING_PHOTOS} photos · At least one required · Up to {MAX_UPLOAD_SIZE_LABEL} each</p>
        </div>
        <UndoNotice notice={media.undoNotice?.kind === "photo" ? media.undoNotice : null} onUndo={media.undo} className="mb-4" />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {images.map((url, index) => <div key={url} className="overflow-hidden rounded-xl border border-slate-200">
            <AuctionPhoto src={url} alt={`Vehicle photo ${index + 1}`} sizes="(min-width: 1024px) 240px, (min-width: 640px) 33vw, 50vw" />
            <div className="flex flex-wrap items-center justify-between gap-2 p-2 text-xs">
              {index === 0 ? <span className="font-bold text-slate-700">Cover photo</span> : <button type="button" aria-label={`Make Cover: photo ${index + 1}`} onClick={() => media.makeCover(url)} className="underline hover:text-slate-950">Make Cover</button>}
              {index > 0 && <button type="button" aria-label={`Move Earlier: photo ${index + 1}`} onClick={() => media.movePhotoEarlier(index)} className="p-1 underline hover:text-slate-950">Move Earlier</button>}
              <button type="button" aria-label={`Remove photo ${index + 1}`} onClick={() => media.removePhoto(index)} className="p-1 text-red-700 underline hover:text-red-900">Remove</button>
            </div>
          </div>)}
        </div>
        <RecordUploads records={records} onUpload={media.addRecord} onLabelChange={media.editRecordLabel} onRemove={media.removeRecord} onUploadingChange={media.uploadingChanged}
          undoNotice={media.undoNotice?.kind === "record" ? media.undoNotice : null} onUndo={media.undo} />
        <div className="mt-6 flex flex-wrap justify-between gap-3"><button type="button" onClick={() => changeStep(1)} className={secondary}>{arrow("←")} Edit Condition</button><button type="button" onClick={() => images.length ? changeStep(3) : setError("Add at least one photo to preview your listing.")} className={primary}>Preview Listing {arrow("→")}</button></div>
      </>}
      {step === 3 && <>
        <div className="mb-5 flex flex-wrap gap-3"><button type="button" disabled={isLoading} onClick={() => changeStep(0)} className={secondary}>Edit Details</button><button type="button" disabled={isLoading} onClick={() => changeStep(1)} className={secondary}>Edit Condition</button><button type="button" disabled={isLoading} onClick={() => changeStep(2)} className={secondary}>Edit Photos</button></div>
        <article className="overflow-hidden rounded-xl border border-slate-200">
          <AuctionPhoto src={images[0]} alt={`${title}, cover photo`} sizes="(min-width: 1024px) 760px, 100vw" className="bg-slate-100" />
          <div className="p-5">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-amber-700">Listing preview · Not submitted</p>
            <h3 className="break-words text-2xl font-bold">{title}</h3>
            <dl className="my-5 grid grid-cols-2 gap-4 text-sm"><div><dt className="text-slate-500">Mileage</dt><dd className="font-semibold">{formatAmount(Number(details.miles))} miles</dd></div><div><dt className="text-slate-500">Location</dt><dd className="break-words font-semibold">{details.location}</dd></div><div><dt className="text-slate-500">Reserve price</dt><dd className="font-semibold">{details.reservePrice === "" ? "No reserve" : formatPrice(Number(details.reservePrice))}</dd></div></dl>
            <dl className="mb-5 grid grid-cols-2 gap-4 text-sm">{vehicleSpecificationFields.map(({ id, label }) => <div key={id}><dt className="text-slate-500">{label}</dt><dd className="font-semibold">{details[id]}</dd></div>)}</dl>
            <p className="mb-4 text-sm"><strong>VIN / chassis (seller-reported):</strong> {details.vin || "Not provided"}</p>
            <VehicleRecords records={records} headingLevel={4} />
            <h4 className="mb-2 mt-5 font-semibold">About This Vehicle</h4><p className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-600">{details.description}</p>
            <div className="mt-6"><VehicleHistory details={details} headingLevel={4} /></div>
            <h4 className="mb-3 mt-6 font-semibold">Photos ({images.length})</h4>
            <div className="grid grid-cols-2 gap-3">{images.map((url, index) => <AuctionPhoto key={url} src={url} alt={`${title}, photo ${index + 1}`} sizes="(min-width: 1024px) 360px, 50vw" className="rounded-lg bg-slate-100" />)}</div>
          </div>
        </article>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-500">{blocked ? "You can save this draft and submit later." : "Submit this draft for review to create your listing."}</p><button type="button" disabled={blocked || isLoading || media.uploading || draft.submissionUncertain || draft.status === "conflict"} {...waitForUpload} onClick={submitListing} className={primary}>{busy === "submit" ? "Submitting…" : "Submit Listing"}</button></div>
      </>}
      </fieldset>
    </div>
  );
}
