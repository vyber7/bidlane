import { z } from "@/domain/schemas/zod";
import { confirmEmailVerification } from "@/server/auth/email-verification";
import { route } from "@/app/api/route-adapter";

const failed = "We couldn’t verify your email. Please try again.";

export const POST = route({
  signIn: "none",
  body: { schema: z.object({ token: z.string().regex(/^[a-f0-9]{64}$/, "Invalid verification link.") }) },
  run: ({ body }) => confirmEmailVerification(body.token),
  refusals: {
    "invalid-link": [400, "This verification link is invalid or expired. Request a new one from your profile."],
    "already-used": [400, "This verification link has already been used."],
    "account-changed": [400, "This verification link no longer matches your account."],
    busy: [503, failed],
  },
  respond: () => Response.json({ verified: true }),
  failure: { event: "email_verification.confirm_failed", message: failed, private: true },
});
