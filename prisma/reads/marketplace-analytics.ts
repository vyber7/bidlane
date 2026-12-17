import { failureCategories } from "@/domain/listing/handoff-failure";
import type { Db } from "mongodb";
import { submissionSteps } from "@/domain/listing/submission-steps";
import type { AuctionResult } from "@/domain/auction/auction-lifecycle";
import { completionFields, type CompletionStep } from "@/domain/listing/transaction-completion";
import { emptyHandoffs, type AnalyticsWindow as Window, type AuctionCounts, type DraftGroup, type HandoffCounts } from "@/domain/marketplace-analytics";

const isDate = (field: string) => ({ $eq: [{ $type: field }, "date"] });
const countIf = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });
const confirmed = (step: CompletionStep) => ({
  $and: Object.values(completionFields[step]).map(field => isDate(`$${field}`)),
});
const outstanding = (step: CompletionStep) => countIf({ $and: ["$stalled", { $not: [`$${step}`] }] });

// Average the middle one or two durations exactly, keeping individual times in MongoDB.
const completionTimes = [
  { $match: { hasHandoff: true, complete: true, finalizedAt: { $type: "date" } } },
  { $project: { _id: 0, duration: { $subtract: ["$lastConfirmation", "$finalizedAt"] } } },
  { $match: { duration: { $gte: 0 } } },
  { $setWindowFields: {
    sortBy: { duration: 1 },
    output: {
      position: { $documentNumber: {} },
      timed: { $count: {}, window: { documents: ["unbounded", "unbounded"] } },
    },
  } },
  { $set: { middle: { $divide: [{ $add: ["$timed", 1] }, 2] } } },
  { $match: { $expr: { $in: ["$position", [{ $floor: "$middle" }, { $ceil: "$middle" }]] } } },
  { $group: { _id: null, timed: { $first: "$timed" }, medianCompletionMs: { $avg: "$duration" } } },
  { $unset: "_id" },
];

async function auctionCounts(database: Db, { since, now }: Window) {
  // Start with Results to keep zero-bid Auctions in both denominators. Group
  // accepted bids per Auction before deduplicating accounts across Auctions.
  const result = await database.collection("Listing").aggregate<{
    totals: Omit<AuctionCounts, "distinctBidders">[];
    handoffs: Pick<HandoffCounts, "total" | "completed" | "reported" | "stalled" | "outstanding">[];
    failures: HandoffCounts["failures"];
    times: Pick<HandoffCounts, "timed" | "medianCompletionMs">[];
    bidders: { count: number }[];
  }>([
    { $match: {
      status: "ENDED",
      result: { $in: ["SOLD", "RESERVE_NOT_MET"] satisfies AuctionResult[] },
      ...(since && { auctionEndsAt: { $gte: since } }),
    } },
    { $project: {
      result: 1,
      finalizedAt: 1,
      payment: confirmed("payment"),
      paperwork: confirmed("paperwork"),
      pickup: confirmed("pickup"),
      lastConfirmation: { $max: Object.values(completionFields).flatMap(roles =>
        Object.values(roles).map(field => `$${field}`)) },
      // Claiming a reminder moves its deadline without restarting the inactivity period.
      deadline: { $ifNull: ["$completionReminderDueAt", "$completionReminderClaimedFor"] },
      failed: isDate("$handoffFailedAt"),
      hasHandoff: { $and: [
        { $eq: ["$result", "SOLD"] },
        { $eq: [{ $type: "$userId" }, "objectId"] },
        { $eq: [{ $type: "$highestBidderId" }, "objectId"] },
        { $ne: ["$highestBidderId", "$userId"] },
      ] },
      failure: { $cond: [
        { $and: [
          { $eq: [{ $type: "$handoffFailedAt" }, "date"] },
          { $in: ["$handoffFailureCategory", Object.keys(failureCategories)] },
        ] },
        "$handoffFailureCategory", null,
      ] },
    } },
    { $set: { complete: { $and: [{ $not: ["$failed"] }, "$payment", "$paperwork", "$pickup"] } } },
    { $lookup: {
      from: "Bid", localField: "_id", foreignField: "listingId", as: "bidders",
      pipeline: [
        { $match: { userId: { $type: "objectId" } } },
        { $group: { _id: "$userId", bids: { $sum: 1 } } },
      ],
    } },
    { $facet: {
      totals: [
        { $group: {
          _id: null,
          ended: { $sum: 1 },
          sold: { $sum: { $cond: [{ $eq: ["$result", "SOLD"] }, 1, 0] } },
          withBids: { $sum: { $cond: [{ $gt: [{ $size: "$bidders" }, 0] }, 1, 0] } },
          bidderEntries: { $sum: { $size: "$bidders" } },
          bids: { $sum: { $sum: "$bidders.bids" } },
        } },
        { $unset: "_id" },
      ],
      handoffs: [
        { $match: { hasHandoff: true } },
        { $lookup: {
          from: "ProblemReport", localField: "_id", foreignField: "listingId", as: "reports",
          pipeline: [{ $limit: 1 }, { $project: { _id: 0, listingId: 1 } }],
        } },
        { $set: { stalled: { $and: [
          { $not: ["$failed"] }, { $not: ["$complete"] }, isDate("$deadline"), { $lte: ["$deadline", now] },
        ] } } },
        { $group: {
          _id: null, total: { $sum: 1 }, completed: countIf("$complete"),
          reported: countIf({ $gt: [{ $size: "$reports" }, 0] }),
          stalled: countIf("$stalled"),
          payment: outstanding("payment"), paperwork: outstanding("paperwork"), pickup: outstanding("pickup"),
        } },
        { $project: {
          _id: 0, total: 1, completed: 1, reported: 1, stalled: 1,
          outstanding: { payment: "$payment", paperwork: "$paperwork", pickup: "$pickup" },
        } },
      ],
      times: completionTimes,
      failures: [
        { $match: { hasHandoff: true, failure: { $ne: null } } },
        { $group: { _id: "$failure", count: { $sum: 1 } } },
        { $project: { _id: 0, category: "$_id", count: 1 } },
      ],
      bidders: [
        { $unwind: "$bidders" },
        { $group: { _id: "$bidders._id" } },
        { $count: "count" },
      ],
    } },
  ]).next();
  return {
    auctions: {
      ...(result?.totals[0] ?? { ended: 0, sold: 0, withBids: 0, bidderEntries: 0, bids: 0 }),
      distinctBidders: result?.bidders[0]?.count ?? 0,
    },
    handoffs: {
      ...emptyHandoffs, ...result?.handoffs[0], ...result?.times[0], failures: result?.failures ?? [],
    },
  };
}

function draftGroups(database: Db, { since, idleThrough }: Window) {
  // One current state per saved Draft, including Relistings. Only bounded
  // step numbers and counts leave Mongo, even for malformed historical JSON.
  return database.collection("ListingDraft").aggregate<DraftGroup>([
    { $match: {
      ...(since && { createdAt: { $gte: since } }),
      publishedListingId: { $type: ["objectId", "null"] },
      deletedAt: { $type: ["date", "null"] },
    } },
    { $project: {
      state: { $switch: {
        branches: [
          { case: "$publishedListingId", then: "submitted" },
          { case: "$deletedAt", then: "deleted" },
          { case: { $lte: ["$updatedAt", idleThrough] }, then: "idle" },
        ],
        default: "inProgress",
      } },
      step: { $cond: ["$deletedAt", "$payload.deletedAtStep", "$payload.step"] },
    } },
    { $group: {
      _id: {
        state: "$state",
        step: { $cond: [
          { $in: ["$step", submissionSteps.map((_, index) => index)] }, "$step", null,
        ] },
      },
      count: { $sum: 1 },
    } },
    { $project: { _id: 0, state: "$_id.state", step: "$_id.step", count: 1 } },
  ]).toArray();
}

export async function readMarketplaceAnalytics(database: Db, window: Window) {
  const [{ auctions, handoffs }, drafts] = await Promise.all([
    auctionCounts(database, window),
    draftGroups(database, window),
  ]);
  return { auctions, handoffs, drafts };
}
