import getCurrentUser from "@/server/queries/getCurrentUser";
import { ApiRequestError } from "@/server/platform/api-request";
import { getReadRepositories } from "@/server/platform/read-repositories";
import { getNativeRepositories } from "@/server/platform/native-repositories";

// Deliberately read the database on each request. A JWT or client-supplied
// role must never preserve admin access after it has been revoked.
export async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user) throw new ApiRequestError(401, "Please sign in to continue.");
  if (user.role !== "ADMIN") throw new ApiRequestError(403, "Admin access required.");
  return user;
}

// Every admin data entry point must authorize itself, including API handlers
// and Server Actions. A page/layout or proxy check alone is insufficient.
export async function getAdminOverview() {
  return readAdminOverview(await requireAdmin());
}

/** The overview for an administrator the caller has already authorized, such as the route adapter's admin policy. */
export async function readAdminOverview(user: Awaited<ReturnType<typeof requireAdmin>>) {
  const [users, listings, liveAuctions] = await Promise.all([
    getNativeRepositories().users.count(),
    getReadRepositories().listings.count(),
    getReadRepositories().listings.count("LIVE"),
  ]);
  return { admin: { id: user.id, name: user.name, email: user.email }, users, listings, liveAuctions };
}
