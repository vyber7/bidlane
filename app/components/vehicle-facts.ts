import { vehicleField, vehicleFields, type VehicleField } from "@/domain/listing/vehicle-details";
import { formatAmount, formatPrice } from "@/domain/utils/format";

type FactField = Extract<VehicleField, { group: "title" | "fact" | "reserve" | "specification" }>;
type FactValues = { [Field in FactField as Field["id"]]?: Field extends { input: "number" } ? number | null : string | null };

const NOT_PROVIDED = "Not provided";

/** The title fields as the Listing title reads them: year, make, model. */
const titleFields = [vehicleField("year"), vehicleField("make"), vehicleField("model")];

function formatFact(field: FactField, values: FactValues): string {
  switch (field.id) {
    case "year": return values.year == null ? NOT_PROVIDED : String(values.year);
    case "miles": return values.miles == null ? NOT_PROVIDED : `${formatAmount(values.miles)} miles`;
    case "reservePrice": return values.reservePrice == null ? "No reserve" : formatPrice(values.reservePrice);
    default: return values[field.id]?.trim() || NOT_PROVIDED;
  }
}

/**
 * The vehicle facts the Listing page and the Review page list, labelled and
 * formatted: the title fields in title order, then the rest in descriptor
 * order. The Reserve is listed only when asked for.
 */
export function vehicleFacts(values: FactValues, { reserve = false } = {}): { label: string; value: string }[] {
  const rest = vehicleFields
    .filter((field): field is Exclude<FactField, { group: "title" }> => field.group === "fact" || field.group === "specification" || (reserve && field.group === "reserve"));
  return [...titleFields, ...rest].map((field) => ({ label: field.factLabel, value: formatFact(field, values) }));
}
