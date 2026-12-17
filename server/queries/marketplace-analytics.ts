import { analyticsWindow, marketplaceAnalytics, type AnalyticsPeriod } from "@/domain/marketplace-analytics";
import { checkAdmin } from "@/server/auth/admin";
import { getReadRepositories } from "@/server/platform/read-repositories";

/** Marketplace-wide counts for administrators only. Authorizes before reading. */
export async function getMarketplaceAnalytics(days: AnalyticsPeriod) {
  const access = await checkAdmin();
  if (!access.ok) return access;

  const window = analyticsWindow(days, new Date());
  const { auctions, drafts, handoffs } = await getReadRepositories().marketplace.analytics(window);
  return { ok: true, ...marketplaceAnalytics(auctions, drafts, handoffs) } as const;
}
