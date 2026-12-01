import getCurrentUser from "@/server/queries/getCurrentUser";
import { authorizeUserChannel } from "@/server/realtime/server";
import { apiErrorResponse, errorResponse, readBoundedBody } from "@/server/platform/api-request";
import { logger } from "@/server/platform/logger";

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", 401);
    let body: FormData;
    const bytes = await readBoundedBody(request, 4096);
    try { body = await new Response(bytes, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData(); } catch { return errorResponse("Invalid authorization request", 400); }
    const socketId = body.get("socket_id");
    const channelName = body.get("channel_name");
    if (typeof socketId !== "string" || !/^\d+\.\d+$/.test(socketId)) return errorResponse("Invalid socket ID", 400);
    if (typeof channelName !== "string") return errorResponse("Forbidden", 403);
    const signature = await authorizeUserChannel(user.id, socketId, channelName);
    if (!signature) return errorResponse("Forbidden", 403);
    return Response.json(signature);
  } catch (error) {
    const response = apiErrorResponse(error);
    if (response) return response;
    logger.error("notification.channel_auth_failed", error);
    return errorResponse("Unable to authorize notifications", 500);
  }
}
