import { administratorRequired, route } from "@/app/api/route-adapter";
import { sanctionSchema } from "@/domain/schemas/sanction";
import { decideSanction } from "@/server/listing/sanctions";

export const POST = route({
  signIn: "admin",
  body: { schema: sanctionSchema },
  run: ({ user, body }) => decideSanction(user.id, body),
  refusals: {
    "not-admin": administratorRequired,
    invalid: [400, "Invalid decision."],
    stale: [409, "This decision is unavailable or has changed. Refresh and review it again."],
    busy: [503, "The account is busy. Please try again."],
  },
  respond: () => Response.json({ ok: true }),
  failure: { private: true, event: "sanction.decision_failed", message: "Could not save the decision." },
});
