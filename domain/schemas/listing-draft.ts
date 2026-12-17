import { submissionSteps } from "@/domain/listing/submission-steps";
import { z } from "@/domain/schemas/zod";
import { isCloudinaryImageUrl, MAX_LISTING_PHOTOS } from "./listing";
import { listingIdSchema } from "./common";
import { vehicleRecordSchema, MAX_VEHICLE_RECORDS } from "./vehicle-trust";
import { vehicleFields, type VehicleFieldId } from "@/domain/listing/vehicle-details";

export const photoChecklistItems = [
  { id: "exterior", label: "Exterior", hint: "Front, rear, both sides, and three-quarter views in even daylight." },
  { id: "interior", label: "Interior", hint: "Seats, dashboard, odometer, controls, and trunk or cargo area." },
  { id: "engine", label: "Engine bay", hint: "A clear overall view, plus relevant components or modifications." },
  { id: "underside", label: "Underside", hint: "Underbody and suspension where safely accessible. Never get under an unsupported vehicle." },
  { id: "wheels", label: "Wheels & tires", hint: "All wheels, tire tread, and any curb damage or unusual wear." },
  { id: "damage", label: "Known damage & flaws", hint: "Close-ups of scratches, rust, dents, leaks, or wear mentioned in your disclosures." },
] as const;
const checklistId = z.enum(["exterior", "interior", "engine", "underside", "wheels", "damage"]);
const text = (max: number) => z.string().max(max).default("");
// Keep incomplete and temporarily invalid inputs as entered. Full listing
// validation runs only at Submission; drafts still have storage/URL bounds.
export const draftDetailsSchema = z.object(
  Object.fromEntries(vehicleFields.map(({ id, maxLength }) => [id, text(maxLength)])) as Record<VehicleFieldId, ReturnType<typeof text>>,
);
export const initialListingDetails = draftDetailsSchema.parse({});
export const draftPayloadSchema = z.object({
  details: draftDetailsSchema,
  images: z.array(z.custom<string>(isCloudinaryImageUrl, { error: "Use uploaded listing photos." })).max(MAX_LISTING_PHOTOS),
  vehicleRecords: z.array(vehicleRecordSchema.extend({ label: z.string().max(100) })).max(MAX_VEHICLE_RECORDS),
  photoChecklist: z.array(checklistId).max(photoChecklistItems.length).transform((items) => [...new Set(items)]),
  step: z.number().int().min(0).max(submissionSteps.length - 1),
});
export const draftRevisionSchema = z.number().int().min(1).max(2147483647);
export const createDraftSchema = z.object({ id: listingIdSchema, saveKey: z.uuid(), payload: draftPayloadSchema });
export const updateDraftSchema = createDraftSchema.omit({ id: true }).extend({ revision: draftRevisionSchema });
// Strict: Submission takes only the saved Draft, never listing data sent with it.
export const submitDraftSchema = z.strictObject({ draftId: listingIdSchema, revision: draftRevisionSchema });
export type DraftPayload = z.output<typeof draftPayloadSchema>;
export type Relisting = { draftId: string; publishedListingId: string | null };
export type ListingDraftDTO = {
  id: string;
  revision: number;
  updatedAt: string;
  payload: DraftPayload;
  publishedListingId: string | null;
};
export const emptyDraftPayload: DraftPayload = {
  details: initialListingDetails, images: [], vehicleRecords: [], photoChecklist: [], step: 0,
};
