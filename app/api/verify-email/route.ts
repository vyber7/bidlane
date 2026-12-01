import { z } from "@/domain/schemas/zod";
import { apiErrorResponse, errorResponse, parseApiInput, readJsonObject } from "@/server/platform/api-request";
import { confirmEmailVerification } from "@/server/auth/email-verification";
import { logger } from "@/server/platform/logger";

const schema = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/, "Invalid verification link.") });
export async function POST(request: Request) {
  try {
    const { token } = parseApiInput(schema, await readJsonObject(request));
    await confirmEmailVerification(token);
    return Response.json({ verified: true });
  } catch (error) {
    const response = apiErrorResponse(error);
    if (response) return response;
    logger.warn("email_verification.confirm_failed");
    return errorResponse("We couldn’t verify your email. Please try again.", 503);
  }
}
