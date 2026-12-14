import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeListing } from "@/app/test/auction-fixtures";
import { toPublicListing } from "@/domain/listing/listing-codec";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  logger: { error: vi.fn() },
}));

vi.mock("@/server/platform/read-repositories", () => ({ getReadRepositories: () => ({ listings: { sold: mocks.findMany } }) }));
vi.mock("@/server/platform/logger", () => ({ logger: mocks.logger }));

import getSoldAuctions from "./getSoldAuctions";

describe("getSoldAuctions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("requests the ten most recently sold Auctions and returns public Listings", async () => {
    const listing = makeListing({ id: "sold-listing", reservePrice: 25000, watchersIds: ["private-watcher"] });
    mocks.findMany.mockResolvedValue([listing]);

    await expect(getSoldAuctions()).resolves.toEqual([toPublicListing(listing)]);
    expect(mocks.findMany).toHaveBeenCalledWith(10);
  });

  it("returns an empty list when sold auctions cannot be loaded", async () => {
    const error = new Error("database unavailable");
    mocks.findMany.mockRejectedValue(error);

    await expect(getSoldAuctions()).resolves.toEqual([]);
    expect(mocks.logger.error).toHaveBeenCalledWith(
      "auctions.sold_fetch_failed",
      error
    );
  });
});
