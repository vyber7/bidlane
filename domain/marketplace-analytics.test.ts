import { describe, expect, it } from "vitest";
import { analyticsWindow, emptyHandoffs, marketplaceAnalytics, parseAnalyticsPeriod, type AuctionCounts } from "./marketplace-analytics";

const noAuctions: AuctionCounts = { ended: 0, sold: 0, withBids: 0, bids: 0, distinctBidders: 0, bidderEntries: 0 };

describe("marketplace analytics", () => {
  it("rates four Failed handoffs among 80 sales and splits failures by declaration category", () => {
    const { auctions, handoffs } = marketplaceAnalytics(
      { ...noAuctions, ended: 100, sold: 80, withBids: 85 }, [],
      { ...emptyHandoffs, total: 80, completed: 60, reported: 8, failures: [
        { category: "paymentReversal", count: 2 },
        { category: "buyerNonpayment", count: 1 },
        { category: "other", count: 1 },
      ] },
    );
    expect(auctions).toMatchObject({ sellThrough: 0.8, participation: 0.85 });
    expect(handoffs).toMatchObject({
      completed: 60, completionRate: 0.75, reported: 8, reportRate: 0.1,
      total: 80, failed: 4, failureRate: 0.05,
      categories: [
        { label: "Buyer failed to pay", count: 1, share: 0.25 },
        { label: "Seller refused to complete the sale", count: 0, share: 0 },
        { label: "Vehicle misrepresentation", count: 0, share: 0 },
        { label: "Payment reversal", count: 2, share: 0.5 },
        { label: "Mutual withdrawal", count: 0, share: 0 },
        { label: "Other", count: 1, share: 0.25 },
      ],
    });
  });

  it("rates sell-through and participation over every finalized Auction", () => {
    const { auctions } = marketplaceAnalytics(
      { ended: 4, sold: 1, withBids: 3, bids: 9, distinctBidders: 4, bidderEntries: 5 },
      [], emptyHandoffs,
    );
    expect(auctions).toMatchObject({ sellThrough: 0.25, participation: 0.75, biddersPerAuction: 1.25 });
  });

  it("reports no rate, rather than zero, when nothing is in the period", () => {
    const { auctions, drafts, handoffs } = marketplaceAnalytics(noAuctions, [], emptyHandoffs);
    expect(auctions).toMatchObject({ sellThrough: null, participation: null, biddersPerAuction: null });
    expect(handoffs).toMatchObject({ completionRate: null, reportRate: null, failureRate: null, medianCompletionMs: null });
    expect(drafts).toMatchObject({ started: 0, abandoned: 0, abandonmentRate: null });
    expect(drafts.steps.map((row) => row.label)).toEqual(["Details", "Condition", "Photos", "Preview"]);
    expect(drafts.steps.every((row) => row.share === null)).toBe(true);
  });

  it("counts deleted and idle Drafts as abandoned at their last saved step", () => {
    const { drafts } = marketplaceAnalytics(noAuctions, [
      { state: "submitted", step: 3, count: 5 },
      { state: "inProgress", step: 1, count: 2 },
      { state: "idle", step: 2, count: 2 },
      { state: "deleted", step: 2, count: 1 },
      { state: "deleted", step: 0, count: 1 },
    ], emptyHandoffs);
    expect(drafts).toMatchObject({ started: 11, submitted: 5, inProgress: 2, idle: 2, deleted: 2, abandoned: 4 });
    expect(drafts.abandonmentRate).toBeCloseTo(4 / 11);
    expect(drafts.steps).toEqual([
      { label: "Details", idle: 0, deleted: 1, abandoned: 1, share: 0.25 },
      { label: "Condition", idle: 0, deleted: 0, abandoned: 0, share: 0 },
      { label: "Photos", idle: 2, deleted: 1, abandoned: 3, share: 0.75 },
      { label: "Preview", idle: 0, deleted: 0, abandoned: 0, share: 0 },
    ]);
  });

  it("adds an Unknown row only for abandoned Drafts without a saved step", () => {
    const { drafts } = marketplaceAnalytics(noAuctions, [
      { state: "submitted", step: null, count: 1 },
      { state: "deleted", step: null, count: 3 },
      { state: "idle", step: 0, count: 1 },
    ], emptyHandoffs);
    expect(drafts.steps.at(-1)).toEqual({ label: "Unknown", idle: 0, deleted: 3, abandoned: 3, share: 0.75 });
    expect(drafts.steps).toHaveLength(5);
  });
});

describe("reporting period", () => {
  it("accepts only the offered periods and falls back to all time", () => {
    expect(parseAnalyticsPeriod("30")).toBe(30);
    expect(parseAnalyticsPeriod("90")).toBe(90);
    for (const days of [undefined, "", "7", "30.0", "null", ["30"]]) expect(parseAnalyticsPeriod(days)).toBeNull();
  });

  it("windows Auctions and Drafts by the period and judges idleness from now", () => {
    const now = new Date("2026-12-16T12:00:00Z");
    expect(analyticsWindow(30, now)).toEqual({
      now,
      since: new Date("2026-11-16T12:00:00Z"),
      idleThrough: new Date("2026-12-09T12:00:00Z"),
    });
    expect(analyticsWindow(null, now).since).toBeNull();
  });
});
