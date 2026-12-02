import { z } from "@/domain/schemas/zod";
import type { NotificationReadScope } from "@/domain/types/account";

const objectId = /^[a-f\d]{24}$/i;

/** Which part of the signed-in user's notification feed to load. */
export const notificationFeedQuerySchema = z.object({
  summary: z.string().optional(),
  view: z.string().optional(),
  cursor: z.string().regex(objectId, "Invalid notification cursor").or(z.literal("")).optional(),
});

const readIds = z.object({
  all: z.undefined().optional(),
  ids: z.array(z.string().regex(objectId)).min(1).max(100),
}).transform(({ ids }): NotificationReadScope => ({ ids: [...new Set(ids)] }));

const readAllBefore = z.object({ all: z.literal(true), ids: z.undefined().optional(), before: z.string() })
  .transform(({ before }): NotificationReadScope => ({ before: new Date(before) }));

/** The notifications to mark read: named ones, or all up to a cutoff that has passed. */
export const notificationReadSchema = z
  .union([readIds, readAllBefore], { error: "Provide notification IDs or an all-read cutoff" })
  .refine((scope) => !("before" in scope) || scope.before <= new Date(), "Invalid notification cutoff");
