import { decode, type JWTDecodeParams } from "next-auth/jwt";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { logger } from "@/server/platform/logger";

// Used by both NextAuth and the authenticated-page proxy. Legacy JWTs have
// version "" and remain valid until the account’s first password reset.
export async function decodeSessionToken(params: JWTDecodeParams) {
  try {
    const token = await decode(params);
    if (!token?.sub || !token.email) return null;
    const user = await getNativeRepositories().users.sessionIdentity(token.sub);
    if (!user || user.email !== token.email || (token.sessionVersion ?? "") !== (user.sessionVersion ?? "")) return null;
    return token;
  } catch {
    logger.warn("auth.session_decode_failed");
    return null;
  }
}
