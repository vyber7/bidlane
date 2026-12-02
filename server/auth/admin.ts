import getCurrentUser from "@/server/queries/getCurrentUser";
import { getReadRepositories } from "@/server/platform/read-repositories";
import { getNativeRepositories } from "@/server/platform/native-repositories";

// Deliberately read the database on each request. A JWT or client-supplied
// role must never preserve admin access after it has been revoked.
export async function checkAdmin() {
  const user = await getCurrentUser();
  if (!user) return { ok: false, reason: "signed-out" } as const;
  if (user.role !== "ADMIN") return { ok: false, reason: "not-admin" } as const;
  return { ok: true, user } as const;
}

// Every admin data entry point must authorize itself, including API handlers
// and Server Actions. A page/layout or proxy check alone is insufficient.
export async function getAdminOverview() {
  const access = await checkAdmin();
  return access.ok ? { ok: true as const, overview: await readAdminOverview(access.user) } : access;
}

/** The overview for an administrator the caller has already authorized, such as the route adapter's admin policy. */
export async function readAdminOverview(user: { id: string; name: string | null; email: string | null }) {
  const [users, listings, liveAuctions] = await Promise.all([
    getNativeRepositories().users.count(),
    getReadRepositories().listings.count(),
    getReadRepositories().listings.count("LIVE"),
  ]);
  return { admin: { id: user.id, name: user.name, email: user.email }, users, listings, liveAuctions };
}
