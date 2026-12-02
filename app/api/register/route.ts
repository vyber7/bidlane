import { registrationSchema } from "@/domain/schemas/account";
import { register } from "@/server/auth/registration";
import { quotaUnavailable, tooManyRequests } from "@/app/api/quota-refusals";
import { route } from "@/app/api/route-adapter";

export const POST = route({
  signIn: "none",
  body: { schema: registrationSchema, maxBytes: 8192 },
  run: ({ body }) => register(body),
  refusals: {
    "rate-limited": ({ retryAfter }) => tooManyRequests(retryAfter),
    unavailable: quotaUnavailable,
    "invalid-email": ({ message }) => [400, message],
    "email-taken": [409, "An account with this email already exists"],
  },
  respond: ({ id }) => Response.json({ id }, { status: 201 }),
  failure: { event: "auth.registration_failed", message: "Unable to create account" },
});
