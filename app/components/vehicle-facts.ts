import { vehicleFields, type VehicleField } from "@/domain/listing/vehicle-details";
import { formatAmount, formatPrice } from "@/domain/utils/format";

type FactField = Extract<VehicleField, { group: "fact" | "reserve" | "specification" }>;
type FactValues = { [Field in FactField as Field["id"]]?: Field extends { input: "number" } ? number | null : string | null };

const NOT_PROVIDED = "Not provided";

function formatFact(field: FactField, values: FactValues): string {
  switch (field.id) {
    case "miles": return values.miles == null ? NOT_PROVIDED : `${formatAmount(values.miles)} miles`;
    case "reservePrice": return values.reservePrice == null ? "No reserve" : formatPrice(values.reservePrice);
    default: return values[field.id]?.trim() || NOT_PROVIDED;
  }
}

/**
 * The vehicle facts the Listing page and the Review page list, labelled and
 * formatted, in descriptor order. The Reserve is listed only when asked for.
 */
export function vehicleFacts(values: FactValues, { reserve = false } = {}): { label: string; value: string }[] {
  return vehicleFields
    .filter((field): field is FactField => field.group === "fact" || field.group === "specification" || (reserve && field.group === "reserve"))
    .map((field) => ({ label: field.factLabel, value: formatFact(field, values) }));
}
