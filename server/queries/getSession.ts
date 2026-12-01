import { getServerSession } from "next-auth";
import { authOptions } from "@/server/auth/auth-config";

export async function getSession() {
  const session = await getServerSession(authOptions);
  return session;
}
