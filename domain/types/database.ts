import type { RelationKeys } from "@prisma/orm-mongo/contract-types";
import type { Models } from "@/prisma/v8/contract.d";

// Model types come from the emitted contract, without relation fields, matching
// what the ORM returns. Read adapters preserve established defaults for fields
// absent in historical documents.
type Row<Model> = Omit<Model, Extract<Model[typeof RelationKeys & keyof Model], PropertyKey> | typeof RelationKeys>;
export type Listing = Row<Models.unbound_Listing>;
export type Bid = Row<Models.unbound_Bid>;
export type Notification = Row<Models.unbound_Notification>;
