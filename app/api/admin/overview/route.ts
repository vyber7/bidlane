import { readAdminOverview } from "@/server/auth/admin";
import { route } from "@/app/api/route-adapter";

export const GET = route({
  signIn: "admin",
  run: async ({ user }) => ({ ok: true as const, overview: await readAdminOverview(user) }),
  refusals: {},
  respond: ({ overview }) => Response.json(overview, { headers: { "Cache-Control": "private, no-store" } }),
  failure: { event: "admin.overview_failed", message: "Unable to load administration overview" },
});
