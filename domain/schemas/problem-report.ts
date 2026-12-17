import { failureCategories } from "@/domain/listing/handoff-failure";
import { z } from "./zod";
import { MAX_INTEGER, requiredTextSchema } from "./common";
import { problemCategories, reportTextLimit } from "@/domain/listing/problem-report";

const message = (required: string) => requiredTextSchema(required).max(reportTextLimit, "Use 2,000 characters or fewer.");

export const problemReportSchema = z.strictObject({
  number: z.number().int().min(1).max(MAX_INTEGER),
  category: z.enum(Object.keys(problemCategories) as (keyof typeof problemCategories)[], { error: "Choose a problem category." }),
  description: message("Describe what happened."),
});

const report = {
  id: z.string().regex(/^[a-f0-9]{24}:[a-f0-9]{24}:[1-9]\d{0,9}$/, "Invalid report ID"),
  revision: z.number().int().min(0).max(MAX_INTEGER),
};

export const ordinaryReportActionSchema = z.discriminatedUnion("action", [
  z.strictObject({ ...report, action: z.literal("review") }),
  z.strictObject({ ...report, action: z.literal("note"), note: message("Enter an internal note.") }),
  z.strictObject({ ...report, action: z.literal("resolve"), resolution: message("Explain the resolution to the reporter.") }),
]);

export const reportActionSchema = z.discriminatedUnion("action", [
  ...ordinaryReportActionSchema.options,
  z.strictObject({
    ...report, action: z.literal("resolve-and-declare-failure"),
    resolution: message("Explain the resolution to the reporter."),
    confirmed: z.literal(true),
    category: z.enum(Object.keys(failureCategories) as (keyof typeof failureCategories)[]),
    explanation: message("Explain the failure for administrators."),
  }),
]);

export type NewProblemReport = z.output<typeof problemReportSchema>;
export type ReportAction = z.output<typeof reportActionSchema>;
