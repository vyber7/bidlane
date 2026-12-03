import { capitalize } from "@/domain/utils/format";

type TitledVehicle = { year: number | string | null | undefined; make: string | null | undefined; model: string | null | undefined };

/**
 * The one "year make model" title a Listing or Draft is shown and sent under.
 * A Draft may lack parts, so blank parts are left out. `capitalized` raises the
 * first letter of the make and the model, as Listing cards and bid panels show them.
 */
export function listingTitle(vehicle: TitledVehicle, { capitalized = false } = {}) {
  const name = (part: string | null | undefined) => (capitalized ? capitalize(part?.trim() ?? "") : part);
  const parts = [vehicle.year, name(vehicle.make), name(vehicle.model)]
    .map((part) => String(part ?? "").trim())
    .filter(Boolean);
  return parts.join(" ") || "Untitled vehicle";
}

/** Shown wherever a Listing has no photo. */
export const DEFAULT_VEHICLE_IMAGE = "/images/default-vehicle-image.png";
