import { passwordResetRequestSchema } from "@/domain/schemas/password-reset";
import { requestPasswordReset, RESET_REQUEST_MESSAGE } from "@/server/auth/password-reset";
import { route } from "@/app/api/route-adapter";

const unavailable = "Password recovery is temporarily unavailable. Please try again later.";

export const POST = route({
  signIn: "none",
  body: { schema: passwordResetRequestSchema },
  run: ({ body }) => requestPasswordReset(body.email),
  refusals: { unavailable: [503, unavailable], busy: [503, unavailable] },
  respond: () => Response.json({ message: RESET_REQUEST_MESSAGE }, { headers: { "Cache-Control": "no-store" } }),
  failure: { event: "password_reset.request_failed", message: unavailable, private: true },
});
