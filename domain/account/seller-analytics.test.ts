import { describe, expect, it } from "vitest";
import { decodeListing } from "@/domain/listing/listing-codec";
import { makeListing } from "@/app/test/auction-fixtures";
import { analyticsTotals, engagementRate, listingAnalytics } from "./seller-analytics";

describe("seller engagement", () => {
  it("counts a viewer once across actions, excluding the seller and Watchers who never opened the Listing", () => {
    const row = listingAnalytics(decodeListing(makeListing({
      seenIds: ["seller", "buyer", "buyer", "reader", "author", "watcher", "bidder"],
      watchersIds: ["buyer", "watcher", "from-card"],
    })), { count: 6, authors: ["buyer", "bidder"] }, { count: 5, authors: ["seller", "buyer", "author"] });

    expect(row).toMatchObject({ watchers: 3, bids: 6, bidders: 2, comments: 5, engaged: 4, viewers: 5 });
    expect(engagementRate(row)).toBe(0.8);
  });

  it("distinguishes no viewers from zero engagement and weights totals by recorded viewers", () => {
    const empty = listingAnalytics(decodeListing(makeListing({ seenIds: ["seller"] })));
    const quiet = listingAnalytics(decodeListing(makeListing({ seenIds: ["a", "b", "c"] })));
    const busy = listingAnalytics(decodeListing(makeListing({ seenIds: ["a"], watchersIds: ["a"] })));
    expect(engagementRate(empty)).toBeNull();
    expect(engagementRate(quiet)).toBe(0);
    expect(engagementRate(analyticsTotals([empty, quiet, busy]))).toBe(0.25);
  });
});
