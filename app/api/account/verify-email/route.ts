import { requestEmailVerification } from "@/server/auth/email-verification";
import { route } from "@/app/api/route-adapter";

const failed = "We couldn’t send your verification email. Please try again in a minute.";

export const POST = route({
  signIn: "user",
  run: ({ user }) => requestEmailVerification(user),
  refusals: {
    unavailable: [503, "Verification email is unavailable. Please try again later."],
    cooldown: [429, "Please wait one minute before requesting another verification email."],
    "send-failed": [502, "We couldn’t send your verification email. Wait one minute and try again."],
    busy: [503, failed],
  },
  respond: ({ status }) => Response.json({ [status]: true }),
  failure: {
    event: "email_verification.request_failed",
    message: failed,
    // Errors here may carry tokens or addresses.
    private: true,
  },
});
