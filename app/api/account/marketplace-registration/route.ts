import { emailVerificationRequired, route } from "@/app/api/route-adapter";
import { registrationRequest } from "@/domain/schemas/marketplace-registration";
import { updateRegistration } from "@/server/auth/marketplace-registration";

export const POST = route({
  signIn: "user",
  body: { schema: registrationRequest, maxBytes: 2048 },
  run: ({ user, body }) => updateRegistration(user, body),
  refusals: {
    unverified: emailVerificationRequired,
    "invalid-code": [400, "That code didn’t match. Check the text and try again."],
    expired: [410, "This code has expired or was used. Refresh your progress or request another code."],
    "sms-unavailable": [503, "SMS verification is unavailable. Check your number and try again in a minute."],
    unavailable: [503, "Verification is temporarily unavailable. Try again later."],
    "rate-limited": ({ retryAfter }) => [429, `Please wait ${retryAfter} seconds before trying again.`, { "Retry-After": String(retryAfter) }],
    stale: [409, "Registration has changed. Refresh the page to continue."],
    "agreement-changed": [409, "The agreement changed. Refresh to read and accept the new version."],
  },
  respond: ({ progress }) => Response.json(progress, { headers: { "Cache-Control": "no-store" } }),
  failure: { event: "marketplace_registration.failed", message: "Couldn’t update registration. Refresh to check your progress.", private: true },
});
