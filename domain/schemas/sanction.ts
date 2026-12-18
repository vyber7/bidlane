import type { TransactionRole } from "@/domain/listing/transaction-completion";
import { z } from "./zod";

export const scopes = ["bidding", "selling"] as const;
export type Scope = (typeof scopes)[number];
const id = z.string().regex(/^[a-f0-9]{24}$/);
const confirmation = {
  confirmed: z.literal(true),
  grounds: z.string().trim().min(1).max(2000),
};
export const sanctionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    ...confirmation,
    action: z.literal("restrict"),
    target: id,
    report: z.string().regex(/^[a-f0-9]{24}:[a-f0-9]{24}:[1-9]\d{0,9}$/),
    scope: z.enum(scopes),
    end: z.iso.datetime().nullable(),
    revision: id.nullable(),
    schedules: z.array(z.string().min(1)).readonly(),
    message: z.string().trim().min(1).max(2000),
  }),
  z.strictObject({ ...confirmation, action: z.literal("lift"), decision: id }),
]);
export type SanctionAction = z.output<typeof sanctionSchema>;
export type Restriction = { id: string; scope: Scope; message: string; end: string | null; cancelled: string[] };
export type PreviewAccount = {
  id: string;
  role: TransactionRole;
  name: string;
  schedules: { key: string; title: string }[];
  revisions: Record<Scope, string | null>;
  active: Scope[];
};
