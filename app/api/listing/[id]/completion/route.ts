import { z } from "@/domain/schemas/zod";
import { listingIdSchema } from "@/domain/schemas/common";
import { completionSteps } from "@/domain/listing/transaction-completion";
import { confirmCompletion, getCompletion } from "@/server/listing/listing-completion";
import { route } from "@/app/api/route-adapter";

const params = z.object({ id: listingIdSchema });
const confirmationSchema = z.object({
  step: z.enum(completionSteps.map(({ id }) => id)),
  completed: z.boolean(),
}).strict();
const refusals = { "not-found": [404, "Sold transaction not found"] } as const;
const headers = { "Cache-Control": "private, no-store" };
const failure = {
  event: "transaction.completion_failed",
  message: "Unable to load or update the checklist. Please try again.",
  private: true,
};

export const GET = route({
  signIn: "user",
  params,
  run: ({ user, params }) => getCompletion(params.id, user.id),
  refusals,
  respond: ({ checklist }) => Response.json(checklist, { headers }),
  failure,
});

export const PATCH = route({
  signIn: "user",
  params,
  body: { schema: confirmationSchema },
  run: ({ user, params, body }) => confirmCompletion(params.id, user.id, body),
  refusals: { ...refusals, failed: [409, "This handoff has failed. The checklist is read-only.", headers], busy: [503, "The checklist is busy. Please try again."] },
  respond: ({ checklist }) => Response.json(checklist, { headers }),
  failure,
});
