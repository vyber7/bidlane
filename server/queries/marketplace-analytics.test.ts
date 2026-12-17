import { emptyHandoffs } from "@/domain/marketplace-analytics";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ checkAdmin: vi.fn(), analytics: vi.fn() }));
vi.mock("@/server/auth/admin", () => ({ checkAdmin: mocks.checkAdmin }));
vi.mock("@/server/platform/read-repositories", () => ({
  getReadRepositories: () => ({ marketplace: { analytics: mocks.analytics } }),
}));
import { getMarketplaceAnalytics } from "./marketplace-analytics";

const auctions = { ended: 2, sold: 1, withBids: 2, bids: 5, distinctBidders: 3, bidderEntries: 3 };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.analytics.mockResolvedValue({ auctions, drafts: [], handoffs: { ...emptyHandoffs, total: 1 } });
});

describe("marketplace analytics access", () => {
  it.each(["signed-out", "not-admin"] as const)("reads nothing for a %s visitor", async (reason) => {
    mocks.checkAdmin.mockResolvedValue({ ok: false, reason });
    expect(await getMarketplaceAnalytics(30)).toEqual({ ok: false, reason });
    expect(mocks.analytics).not.toHaveBeenCalled();
  });

  it("reads the requested period for an administrator", async () => {
    mocks.checkAdmin.mockResolvedValue({ ok: true, user: { id: "admin" } });
    const result = await getMarketplaceAnalytics(90);
    expect(result).toMatchObject({
      ok: true, auctions: { sellThrough: 0.5, participation: 1 },
      handoffs: { total: 1, failed: 0, failureRate: 0, completionRate: 0, reportRate: 0 },
    });
    const [{ since, idleThrough }] = mocks.analytics.mock.calls[0];
    expect(Date.now() - since.getTime()).toBeCloseTo(90 * 86_400_000, -4);
    expect(Date.now() - idleThrough.getTime()).toBeCloseTo(7 * 86_400_000, -4);
  });
});
