import getCurrentUser from "@/server/queries/getCurrentUser";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import {
  ApiRequestError,
  apiErrorResponse,
  errorResponse,
  readJsonObject,
} from "@/server/platform/api-request";
import { logger } from "@/server/platform/logger";

export async function PATCH(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", 401);
    const body = await readJsonObject(request);
    const data: { outbidEmailsEnabled?: boolean; endingSoonEmailsEnabled?: boolean } = {};
    for (const key of ["outbidEmailsEnabled", "endingSoonEmailsEnabled"] as const) {
      if (!(key in body)) continue;
      if (typeof body[key] !== "boolean")
        throw new ApiRequestError(400, "Email preferences must be true or false");
      data[key] = body[key];
    }
    if (!Object.keys(data).length)
      throw new ApiRequestError(400, "Provide an email preference");
    const preferences = await getNativeRepositories().users.updatePreferences(user.id, data);
    return Response.json(preferences);
  } catch (error) {
    const response = apiErrorResponse(error);
    if (response) return response;
    logger.error("notification.preferences_failed", error);
    return errorResponse("Unable to save email preferences", 500);
  }
}
