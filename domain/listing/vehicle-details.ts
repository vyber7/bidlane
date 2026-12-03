import { MAX_INTEGER } from "@/domain/schemas/common";

/**
 * Where a seller-entered field is shown: "title" fields make up the Listing
 * title, "fact" fields are the short vehicle facts, "reserve" is shown only to
 * the seller and administrators, and the rest have their own sections.
 */
export type VehicleFieldGroup = "title" | "fact" | "reserve" | "specification" | "description" | "disclosure";

type FieldBase<Id extends string, Group extends VehicleFieldGroup> = {
  id: Id;
  /** The form label. */
  label: string;
  /** The label beside the value on the Listing and Review pages. */
  factLabel: string;
  group: Group;
  /** The most characters a seller can enter, and a Draft can store. */
  maxLength: number;
  optional?: true;
};
type TextField<Id extends string, Group extends VehicleFieldGroup> = FieldBase<Id, Group> & {
  input: "text" | "textarea"; placeholder?: string; hint?: string;
};
type NumberField<Id extends string, Group extends VehicleFieldGroup> = FieldBase<Id, Group> & {
  input: "number"; min: number; readonly max: number;
  /** How the Listing and Review pages show the value: "USD" as a price, any other unit after the grouped number, plain digits when absent. */
  unit?: string;
  /** What the Listing and Review pages show when the field is left blank, if not "Not provided". */
  absentFact?: string;
};
type SelectField<Id extends string> = FieldBase<Id, "specification"> & {
  input: "select"; options: readonly string[];
};

const DISCLOSURE_LENGTH = 4000;
/** Draft storage for a number still being typed. */
const NUMBER_TEXT_LENGTH = 32;
const SELECT_TEXT_LENGTH = 100;

const specification = <const Id extends string, const Options extends readonly string[]>(id: Id, label: string, options: Options) =>
  ({ id, label, factLabel: label, group: "specification", input: "select", maxLength: SELECT_TEXT_LENGTH, options }) satisfies SelectField<Id>;

const disclosure = <const Id extends string>(id: Id, label: string, hint: string, placeholder: string) =>
  ({ id, label, factLabel: label, group: "disclosure", input: "textarea", maxLength: DISCLOSURE_LENGTH, hint, placeholder }) satisfies TextField<Id, "disclosure">;

export const vehicleSpecificationFields = [
  specification("transmission", "Transmission", ["Manual", "Automatic", "Automated manual", "CVT", "Direct drive", "Other", "Unknown"]),
  specification("drivetrain", "Drivetrain", ["Front-wheel drive", "Rear-wheel drive", "All-wheel drive", "Four-wheel drive", "Other", "Unknown"]),
  specification("titleStatus", "Title status", ["Clean", "Salvage", "Rebuilt", "Bill of sale only", "Other", "Unknown"]),
] as const;

export const vehicleDisclosureFields = [
  disclosure("serviceHistory", "Service history",
    "Include recent work, dates or mileage, and available records. If the history is unknown or records are unavailable, say so.",
    "e.g. Oil service at 42,000 miles in June 2026. Receipts available; earlier history unknown."),
  disclosure("modifications", "Modifications",
    "Describe changes from factory specification, who performed the work, and whether original parts are included. If none are known, write “None known.”",
    "e.g. Aftermarket exhaust installed in 2024. Original exhaust included."),
  disclosure("knownFlaws", "Known flaws",
    "Disclose known mechanical, electrical, body, paint, or interior issues, including damage and warning lights. If none are known, write “None known.”",
    "e.g. Stone chips on the hood and wear on the driver’s seat. Air conditioning needs attention."),
] as const;

/**
 * Every seller-entered vehicle field, once, in display order: the title
 * fields, the facts, the Reserve, the specification, the description and the
 * disclosures. Both forms render them in this order, and the Listing and Draft
 * schemas take their limits from them.
 */
export const vehicleFields = [
  { id: "make", label: "Make", factLabel: "Make", group: "title", input: "text", maxLength: 100, placeholder: "e.g. Porsche…" },
  { id: "model", label: "Model", factLabel: "Model", group: "title", input: "text", maxLength: 100, placeholder: "e.g. 911 Carrera…" },
  {
    id: "year", label: "Year", factLabel: "Year", group: "title", input: "number", maxLength: NUMBER_TEXT_LENGTH, min: 1886,
    // Read at use, so long-running processes accept next year's models.
    get max() { return new Date().getFullYear() + 1; },
  },
  { id: "miles", label: "Mileage", factLabel: "Mileage", group: "fact", input: "number", maxLength: NUMBER_TEXT_LENGTH, min: 0, max: MAX_INTEGER, unit: "miles" },
  { id: "location", label: "Location", factLabel: "Location", group: "fact", input: "text", maxLength: 200, placeholder: "City, State…" },
  {
    id: "vin", label: "VIN or chassis number (optional)", factLabel: "VIN / chassis", group: "fact", input: "text", maxLength: 30, optional: true,
    placeholder: "VIN, or chassis number for older or imported vehicles…",
  },
  {
    id: "reservePrice", label: "Reserve price in USD (optional)", factLabel: "Reserve", group: "reserve", input: "number",
    maxLength: NUMBER_TEXT_LENGTH, min: 0, max: MAX_INTEGER, optional: true, unit: "USD", absentFact: "No reserve",
  },
  ...vehicleSpecificationFields,
  { id: "description", label: "Description", factLabel: "Description", group: "description", input: "textarea", maxLength: 10000 },
  ...vehicleDisclosureFields,
] as const satisfies readonly (TextField<string, VehicleFieldGroup> | NumberField<string, "title" | "fact" | "reserve"> | SelectField<string>)[];

export type VehicleField = typeof vehicleFields[number];
export type VehicleFieldId = VehicleField["id"];

export function vehicleField<Id extends VehicleFieldId>(id: Id): Extract<VehicleField, { id: Id }> {
  return vehicleFields.find((field) => field.id === id) as Extract<VehicleField, { id: Id }>;
}

export type VehicleDetails = Partial<Record<
  typeof vehicleSpecificationFields[number]["id"] | typeof vehicleDisclosureFields[number]["id"],
  string | null
>>;
