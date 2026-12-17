import { failureCategories, type FailureCategory } from "./listing/handoff-failure";
import { submissionSteps } from "./listing/submission-steps";

export const idleDays = 7;
const day = 24 * 60 * 60 * 1000;

// Trailing days to report on; null reports all time.
export const analyticsPeriods = [30, 90, null] as const;
export type AnalyticsPeriod = (typeof analyticsPeriods)[number];

export function parseAnalyticsPeriod(days: string | string[] | undefined): AnalyticsPeriod {
  return analyticsPeriods.find((period) => period !== null && String(period) === days) ?? null;
}

export function analyticsWindow(days: AnalyticsPeriod, now: Date) {
  return {
    since: days === null ? null : new Date(now.getTime() - days * day),
    idleThrough: new Date(now.getTime() - idleDays * day),
  };
}
export type AnalyticsWindow = ReturnType<typeof analyticsWindow>;

export type AuctionCounts = {
  ended: number;
  sold: number;
  withBids: number;
  bids: number;
  distinctBidders: number;
  // A bidder who participates in two Auctions contributes twice here.
  bidderEntries: number;
};

// A null category groups Handoffs without a declaration.
export type HandoffGroup = { category: FailureCategory | null; count: number };

export type DraftGroup = {
  state: "submitted" | "inProgress" | "idle" | "deleted";
  step: number | null;
  count: number;
};

function divide(count: number, total: number) {
  return total ? count / total : null;
}

export function marketplaceAnalytics(auctions: AuctionCounts, groups: DraftGroup[], handoffGroups: HandoffGroup[]) {
  const total = handoffGroups.reduce((sum, group) => sum + group.count, 0);
  const failed = handoffGroups.reduce((sum, group) => group.category === null ? sum : sum + group.count, 0);

  const totals = { started: 0, submitted: 0, inProgress: 0, idle: 0, deleted: 0 };
  const steps = submissionSteps.map(({ label }) => ({ label: String(label), idle: 0, deleted: 0 }));
  const unknown = { label: "Unknown", idle: 0, deleted: 0 };
  for (const { state, step, count } of groups) {
    totals.started += count;
    totals[state] += count;
    if (state === "deleted" || state === "idle") {
      const row = step === null ? unknown : steps[step] ?? unknown;
      row[state] += count;
    }
  }
  if (unknown.idle || unknown.deleted) steps.push(unknown);
  const abandoned = totals.idle + totals.deleted;
  return {
    auctions: {
      ...auctions,
      sellThrough: divide(auctions.sold, auctions.ended),
      participation: divide(auctions.withBids, auctions.ended),
      biddersPerAuction: divide(auctions.bidderEntries, auctions.ended),
    },
    handoffs: {
      total,
      failed,
      failureRate: divide(failed, total),
      categories: Object.entries(failureCategories).map(([category, label]) => {
        const count = handoffGroups.find(group => group.category === category)?.count ?? 0;
        return { label, count, share: divide(count, failed) };
      }),
    },
    drafts: {
      ...totals,
      abandoned,
      abandonmentRate: divide(abandoned, totals.started),
      steps: steps.map(row => ({
        ...row,
        abandoned: row.idle + row.deleted,
        share: divide(row.idle + row.deleted, abandoned),
      })),
    },
  };
}
