import { getAdminOverview } from "@/server/auth/admin";
import { apiErrorResponse, errorResponse } from "@/server/platform/api-request";
import { logger } from "@/server/platform/logger";

export async function GET() {
  try {
    return Response.json(await getAdminOverview(), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const response = apiErrorResponse(error);
    if (response) return response;
    logger.error("admin.overview_failed", error);
    return errorResponse("Unable to load administration overview", 500);
  }
}
