import { failureCategories } from "@/domain/listing/handoff-failure";
import type { Db } from "mongodb";
import { submissionSteps } from "@/domain/listing/submission-steps";
import type { AuctionResult } from "@/domain/auction/auction-lifecycle";
import type { AnalyticsWindow as Window, AuctionCounts, DraftGroup, HandoffGroup } from "@/domain/marketplace-analytics";

async function auctionCounts(database: Db, { since }: Window) {
  // Start with Results to keep zero-bid Auctions in both denominators. Group
  // accepted bids per Auction before deduplicating accounts across Auctions.
  const result = await database.collection("Listing").aggregate<{
    totals: Omit<AuctionCounts, "distinctBidders">[];
    handoffs: HandoffGroup[];
    bidders: { count: number }[];
  }>([
    { $match: {
      status: "ENDED",
      result: { $in: ["SOLD", "RESERVE_NOT_MET"] satisfies AuctionResult[] },
      ...(since && { auctionEndsAt: { $gte: since } }),
    } },
    { $project: {
      result: 1,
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
      // One row per Auction, independent of report history and checklist progress.
      handoffs: [
        { $match: { hasHandoff: true } },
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
    handoffs: result?.handoffs ?? [],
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
