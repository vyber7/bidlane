import { passwordResetSchema } from "@/domain/schemas/password-reset";
import { resetPassword } from "@/server/auth/password-reset";
import { route } from "@/app/api/route-adapter";

const failed = "Could not reset your password. Please try again.";

export const POST = route({
  signIn: "none",
  body: { schema: passwordResetSchema },
  run: ({ body }) => resetPassword(body.token, body.password),
  refusals: {
    "invalid-link": [400, "This reset link is invalid, expired, or already used. Request a new one."],
    busy: [503, failed],
  },
  respond: () => Response.json({ success: true }, { headers: { "Cache-Control": "no-store" } }),
  failure: { event: "password_reset.confirm_failed", message: failed, private: true },
});
