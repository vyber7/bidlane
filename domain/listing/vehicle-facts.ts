import { vehicleField, vehicleFields, type VehicleField } from "@/domain/listing/vehicle-details";
import { formatAmount, formatPrice } from "@/domain/utils/format";

type FactField = Extract<VehicleField, { group: "title" | "fact" | "reserve" | "specification" }>;
type FactValues = { [Field in FactField as Field["id"]]?: Field extends { input: "number" } ? number | null : string | null };

const NOT_PROVIDED = "Not provided";

/** The title fields as the Listing title reads them: year, make, model. */
const titleFields = [vehicleField("year"), vehicleField("make"), vehicleField("model")];

function formatNumber(field: Extract<FactField, { input: "number" }>, value: number): string {
  if (!("unit" in field)) return String(value);
  return field.unit === "USD" ? formatPrice(value) : `${formatAmount(value)} ${field.unit}`;
}

function formatFact(field: FactField, values: FactValues): string {
  const absent = "absentFact" in field ? field.absentFact : NOT_PROVIDED;
  if (field.input === "number") {
    const value = values[field.id];
    return value == null ? absent : formatNumber(field, value);
  }
  return values[field.id]?.trim() || absent;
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
