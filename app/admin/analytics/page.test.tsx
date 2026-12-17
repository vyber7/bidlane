import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ analytics: vi.fn(), redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/server/queries/marketplace-analytics", () => ({ getMarketplaceAnalytics: mocks.analytics }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect, notFound: mocks.notFound }));
import MarketplaceAnalyticsPage from "./page";
import { renderToStaticMarkup } from "react-dom/server";
import { emptyHandoffs, marketplaceAnalytics } from "@/domain/marketplace-analytics";

const render = async (days?: string | string[]) =>
  renderToStaticMarkup(await MarketplaceAnalyticsPage({ searchParams: Promise.resolve({ days }) }));
const report = (...args: Parameters<typeof marketplaceAnalytics>) => ({ ok: true, ...marketplaceAnalytics(...args) });
const noAuctions = { ended: 0, sold: 0, withBids: 0, bids: 0, distinctBidders: 0, bidderEntries: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.redirect.mockImplementation(() => { throw new Error("redirect"); });
  mocks.notFound.mockImplementation(() => { throw new Error("not-found"); });
});

describe("marketplace analytics page", () => {
  it("shows sell-through, participation and where sellers stopped", async () => {
    mocks.analytics.mockResolvedValue(report(
      { ended: 4, sold: 1, withBids: 3, bids: 1234, distinctBidders: 4, bidderEntries: 5 },
      [
        { state: "submitted", step: 3, count: 6 },
        { state: "idle", step: 2, count: 3 },
        { state: "deleted", step: null, count: 1 },
      ],
      { ...emptyHandoffs, total: 1 },
    ));
    const html = await render("90");
    expect(mocks.analytics).toHaveBeenCalledWith(90);
    expect(html).toContain("25%");
    expect(html).toContain("1 of 4 auctions sold");
    expect(html).toContain("0 of 1 handoff failed");
    expect(html).toContain(">0%<");
    expect(html.match(/>Unavailable</g)).toHaveLength(7);
    expect(html).toContain("75%");
    expect(html).toContain("3 of 4 auctions received bids");
    expect(html).toContain("1,234");
    expect(html).toContain("1.25");
    expect(html).toContain("no saved changes for at least 7 days");
    expect(html).toContain("4 of 10 drafts abandoned");
    expect(html).toContain("Where Sellers Stopped");
    expect(html).toMatch(/<th scope="row"[^>]*>Photos<\/th><td[^>]*>3<\/td><td[^>]*>0<\/td><td[^>]*>3<\/td>/);
    expect(html).toMatch(/<th scope="row"[^>]*>Unknown<\/th>/);
    expect(html).toMatch(/aria-current="page"[^>]*>90 days</);
  });

  it("shows completion, timed sample size, outstanding steps, reports and failure shares", async () => {
    mocks.analytics.mockResolvedValue(report(
      { ...noAuctions, ended: 100, sold: 80 }, [],
      {
        total: 80, completed: 60, reported: 8, stalled: 5, timed: 50, medianCompletionMs: 36 * 3600_000,
        outstanding: { payment: 2, paperwork: 4, pickup: 3 },
        failures: [{ category: "paymentReversal", count: 2 }, { category: "other", count: 2 }],
      },
    ));
    const html = await render();
    expect(html).toContain("60 of 80 handoffs complete");
    expect(html).toContain(">75%<");
    expect(html).toContain("1d 12h");
    expect(html).toContain("50 of 60 completed handoffs timed");
    expect(html).toContain("8 of 80 handoffs with at least one report");
    expect(html).toContain(">10%<");
    expect(html).toContain("Stalled Handoffs (5)");
    expect(html).toContain("at least 72 hours");
    expect(html).toMatch(/Payment<\/dt><dd[^>]*>2</);
    expect(html).toMatch(/Paperwork<\/dt><dd[^>]*>4</);
    expect(html).toMatch(/Pickup<\/dt><dd[^>]*>3</);
    expect(html).toContain("Handoff failure rate");
    expect(html).toContain("4 of 80 handoffs failed");
    expect(html).toContain(">5%<");
    expect(html).toMatch(/Payment reversal<\/th><td[^>]*>2<\/td><td[^>]*>50%</);
    expect(html).toMatch(/Mutual withdrawal<\/th><td[^>]*>0<\/td><td[^>]*>0%</);
  });

  it.each([[0, "Under 1 min"], [90_000, "2 min"], [5_400_000, "1h 30m"]] as const)(
    "displays a measured duration of %i ms", async (medianCompletionMs, display) => {
      mocks.analytics.mockResolvedValue(report(
        { ...noAuctions, ended: 1, sold: 1 }, [],
        { ...emptyHandoffs, total: 1, completed: 1, timed: 1, medianCompletionMs },
      ));
      expect(await render()).toContain(display);
    },
  );

  it("explains an empty period instead of showing zero rates", async () => {
    mocks.analytics.mockResolvedValue(report(noAuctions, [], emptyHandoffs));
    const html = await render(["30", "90"]);
    expect(mocks.analytics).toHaveBeenCalledWith(null);
    expect(html).toContain("0 of 0 handoffs failed");
    expect(html.match(/>Unavailable</g)).toHaveLength(10);
    expect(html).toContain("No finalized auctions in this period.");
    expect(html).toContain("No drafts started in this period.");
    expect(html).not.toContain("Where Sellers Stopped");
    expect(html).toMatch(/aria-current="page"[^>]*>All time</);
  });

  it("omits the step table when no Draft was abandoned", async () => {
    mocks.analytics.mockResolvedValue(report(noAuctions, [{ state: "inProgress", step: 0, count: 2 }], emptyHandoffs));
    const html = await render();
    expect(html).toContain("0 of 2 drafts abandoned");
    expect(html).not.toContain("Where Sellers Stopped");
  });

  it("sends anonymous visitors to sign-in", async () => {
    mocks.analytics.mockResolvedValue({ ok: false, reason: "signed-out" });
    await expect(render()).rejects.toThrow("redirect");
    expect(mocks.redirect).toHaveBeenCalledWith("/signin?callbackUrl=%2Fadmin%2Fanalytics");
  });

  it("does not reveal the page to a regular account", async () => {
    mocks.analytics.mockResolvedValue({ ok: false, reason: "not-admin" });
    await expect(render()).rejects.toThrow("not-found");
  });
});
