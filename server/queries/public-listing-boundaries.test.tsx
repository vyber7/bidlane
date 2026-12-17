import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { makeListing } from "@/app/test/auction-fixtures";
import { decodeListing, toPublicListing, type PublicListing, type SellerListing } from "@/domain/listing/listing-codec";

const mocks = vi.hoisted(() => ({ find: vi.fn(), snapshot: vi.fn(), latestBids: vi.fn(), watchlist: vi.fn(), user: vi.fn(), drafts: vi.fn(), browser: vi.fn(), featured: vi.fn(), dashboard: vi.fn() }));
vi.mock("@/server/platform/native-repositories", () => ({
  getNativeRepositories: () => ({ savedSearches: { list: async () => [] }, drafts: { list: mocks.drafts, relistings: async () => new Map() }, engagement: { watchlist: mocks.watchlist } }),
  withNativeTransaction: () => { throw new Error("Unexpected native transaction in this test"); },
}));
vi.mock("@/server/platform/read-repositories", () => ({ getReadRepositories: () => ({
  listings: { find: mocks.snapshot, public: mocks.find, liveExcept: mocks.find, sold: mocks.find, owned: mocks.find },
  bids: { latestForListings: mocks.latestBids }, sellers: { identity: async () => null },
}) }));
vi.mock("@/server/queries/getBids", () => ({ default: async () => [] }));
vi.mock("@/server/queries/getComments", () => ({ default: async () => [] }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/queries/current-user", () => ({ getAccountUser: mocks.user }));
vi.mock("@/app/(site)/components/AuctionBrowser", () => ({ default: ({ listings }: { listings: PublicListing[] }) => { mocks.browser(listings); return null; } }));
vi.mock("@/app/(site)/components/FeaturedAuction", () => ({ default: ({ listing }: { listing: PublicListing }) => { mocks.featured(listing); return null; } }));
vi.mock("@/app/account/components/ListingDrafts", () => ({ default: () => null }));
vi.mock("@/app/account/components/ListingsDashboard", () => ({ default: (props: { uploaded: SellerListing[]; initialWatching: PublicListing[] }) => { mocks.dashboard(props); return null; } }));
import Home from "@/app/(site)/page";
import AccountListings from "@/app/account/listings/page";
import { getListingPageView } from "@/server/queries/listing-page-view";
import getSoldAuctions from "@/server/queries/getSoldAuctions";

const privateKeys = ["handoffFailedAt", "handoffFailureCategory", "relisting", "reservePrice", "watchersIds", "seenIds", "biddersIds", "commenterIds", "commentsIds", "reviewNote", "reviewStatus", "reviewRevision", "endingSoonReminderAt", "futureSecret"];
const record = (userId = "seller") => ({ ...makeListing({ userId, status: "UPCOMING", reviewStatus: "APPROVED", reservePrice: 98765, watchersIds: ["buyer", "other-watcher"], seenIds: ["private-viewer"], reviewNote: "Private feedback" }), futureSecret: "secret" });
const expectPublic = (listing: PublicListing) => {
  for (const field of privateKeys) expect(listing).not.toHaveProperty(field);
  expect(listing).toMatchObject({ isNoReserve: false, watcherCount: 2 });
};

beforeEach(() => { vi.clearAllMocks(); mocks.find.mockResolvedValue([record()]); mocks.latestBids.mockResolvedValue([]); mocks.watchlist.mockResolvedValue([toPublicListing(record(), "buyer")]); mocks.user.mockResolvedValue({ id: "buyer" }); mocks.drafts.mockResolvedValue([]); });

describe("server-to-client listing boundaries", () => {
  it("shows the latest bid and links its auction between the hero and inventory", async () => {
    mocks.latestBids.mockResolvedValue([{
      id: "bid-1", bidderName: "alex", amount: 12500,
      listingId: "auction-1", auctionTitle: "2020 Porsche 911",
    }]);
    const html = renderToStaticMarkup(await Home());
    const hero = html.indexOf("<h1");
    const latestBids = html.indexOf("Latest Bids");
    const inventory = html.indexOf("Inventory");
    expect(hero).toBeGreaterThan(-1);
    expect(latestBids).toBeGreaterThan(hero);
    expect(inventory).toBeGreaterThan(latestBids);
    const feed = html.slice(latestBids, inventory);
    expect(feed).toContain("$12,500");
    expect(feed).toContain("by Alex");
    expect(feed).toContain('href="/listing/auction-1"');
    expect(feed).toContain("2020 Porsche 911");
  });

  it.each([null, { id: "buyer" }])("projects every homepage client payload for viewer %j", async (viewer) => {
    mocks.user.mockResolvedValue(viewer);
    renderToStaticMarkup(await Home());
    const browser = mocks.browser.mock.calls[0][0];
    const featured = mocks.featured.mock.calls[0][0];
    expectPublic(browser[0]); expectPublic(featured);
    expect(browser[0].isWatching).toBe(Boolean(viewer));
  });

  const relatedAuctions = async () => {
    mocks.snapshot.mockResolvedValue(decodeListing(makeListing({ id: "abcdef0123456789abcdef02", status: "LIVE", reviewStatus: "APPROVED" })));
    return (await getListingPageView("abcdef0123456789abcdef02", null))!.related;
  };
  it.each([["related live", relatedAuctions], ["sold", getSoldAuctions]] as const)("projects %s sidebar records", async (_name, getAuctions) => {
    const records = await getAuctions();
    expect(records).toHaveLength(1);
    expectPublic(records[0]);
    expect(records[0].isWatching).toBe(false);
  });

  it("offers Relisting only on eligible My Vehicles rows without passing the failure details", async () => {
    mocks.user.mockResolvedValue({ id: "seller" });
    const sold = { ...record(), status: "ENDED", result: "SOLD", highestBidderId: "buyer" };
    const failed = { ...sold, id: "failed", handoffFailedAt: new Date(), handoffFailureCategory: "paymentReversal" };
    mocks.find.mockResolvedValueOnce([sold, failed]);
    renderToStaticMarkup(await AccountListings());
    const { uploaded } = mocks.dashboard.mock.calls[0][0];
    expect(uploaded[0].relisting).toBeUndefined();
    expect(uploaded[1]).toMatchObject({ result: "SOLD", relisting: null });
    expect(uploaded[1]).not.toHaveProperty("handoffFailedAt");
    expect(uploaded[1]).not.toHaveProperty("handoffFailureCategory");
  });

  it("limits watched listings to public fields and uploaded listings to authorized management fields", async () => {
    mocks.find.mockResolvedValueOnce([record("buyer")]);
    renderToStaticMarkup(await AccountListings());
    const { uploaded, initialWatching } = mocks.dashboard.mock.calls[0][0];
    expectPublic(initialWatching[0]);
    expect(initialWatching[0].isWatching).toBe(true);
    expect(mocks.watchlist).toHaveBeenCalledWith("buyer");
    expect(uploaded[0]).toMatchObject({ reservePrice: 98765, reviewNote: "Private feedback" });
    for (const field of ["watchersIds", "seenIds", "biddersIds", "commenterIds", "commentsIds", "futureSecret"]) expect(uploaded[0]).not.toHaveProperty(field);
  });
});
