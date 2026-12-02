import getCurrentUser from "@/server/queries/getCurrentUser";
import { authorizeUserChannel } from "@/server/realtime/server";
import { bodyRefusals, readBoundedBody } from "@/app/api/request-body";
import { refusalResponse } from "@/app/api/route-adapter";
import { logger } from "@/server/platform/logger";

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return refusalResponse([401, "Unauthorized"]);
    const read = await readBoundedBody(request, 4096);
    if (!read.ok) return refusalResponse(bodyRefusals[read.reason]);
    let body: FormData;
    try { body = await new Response(read.bytes, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData(); } catch { return refusalResponse([400, "Invalid authorization request"]); }
    const socketId = body.get("socket_id");
    const channelName = body.get("channel_name");
    if (typeof socketId !== "string" || !/^\d+\.\d+$/.test(socketId)) return refusalResponse([400, "Invalid socket ID"]);
    if (typeof channelName !== "string") return refusalResponse([403, "Forbidden"]);
    const signature = await authorizeUserChannel(user.id, socketId, channelName);
    if (!signature) return refusalResponse([403, "Forbidden"]);
    return Response.json(signature);
  } catch (error) {
    logger.error("notification.channel_auth_failed", error);
    return refusalResponse([500, "Unable to authorize notifications"]);
  }
}
