import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { makeBid, makeComment, makeListing, makePublicListing, makeSellerListing } from "@/app/test/auction-fixtures";
import { decodeListing } from "@/domain/listing/listing-codec";
import type { Listing } from "@/domain/types/database";
import type { ListingPageView } from "@/server/queries/listing-page-view";
import { vehicleFactsIn } from "@/app/test/vehicle-facts";

vi.mock("@/server/platform/native-repositories", () => ({ getNativeRepositories: () => ({ marketplaceRegistrations: { find: async () => null }, sanctions: { current: mocks.restrictions } }) }));
const mocks = vi.hoisted(() => ({ view: vi.fn(), user: vi.fn(), restrictions: vi.fn().mockResolvedValue([]) }));
vi.mock("@/server/queries/listing-page-view", () => ({ getListingPageView: mocks.view, findListingSnapshot: vi.fn() }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("not-found"); },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
import ListingPage from "./page";

const id = "abcdef0123456789abcdef01";
const sold = { status: "ENDED", result: "SOLD", currentBid: 12000, highestBidderId: "buyer" } as const;

/** A view as the query would give it to a visitor, with the parts under test replaced. */
function given(stored: Partial<Listing> = {}, { sections, ...view }: Partial<Omit<ListingPageView, "sections">> & { sections?: Partial<ListingPageView["sections"]> } = {}) {
  mocks.view.mockResolvedValue({
    listing: decodeListing(makeListing(stored)),
    auction: makePublicListing(stored),
    viewer: null,
    review: null,
    transaction: null,
    bids: [],
    comments: [],
    seller: { name: "Seller", emailVerified: false },
    related: [],
    ...view,
    sections: { statusBar: true, comments: true, startForm: false, editor: null, ...sections },
  } satisfies ListingPageView);
}
const visit = () => ListingPage({ params: Promise.resolve({ id }) });
const html = async () => renderToStaticMarkup(await visit());

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue(null);
});

describe("the Listing page", () => {
  it("lists the vehicle facts with their labels, in order, without the Reserve", async () => {
    given({ miles: 42000, location: "Austin, TX", vin: "WP0ZZZ99ZTS392124", transmission: "Manual", drivetrain: "Rear-wheel drive", titleStatus: "Clean", reservePrice: 50000 });
    expect(vehicleFactsIn(await html())).toEqual([
      ["Year", "2020"],
      ["Make", "Porsche"],
      ["Model", "911"],
      ["Mileage", "42,000 miles"],
      ["Location", "Austin, TX"],
      ["VIN / chassis", "WP0ZZZ99ZTS392124"],
      ["Transmission", "Manual"],
      ["Drivetrain", "Rear-wheel drive"],
      ["Title status", "Clean"],
    ]);
  });

  it("reads missing optional facts as not provided", async () => {
    given({ vin: "  ", transmission: null, drivetrain: null, titleStatus: null });
    expect(vehicleFactsIn(await html()).slice(5)).toEqual([
      ["VIN / chassis", "Not provided"],
      ["Transmission", "Not provided"],
      ["Drivetrain", "Not provided"],
      ["Title status", "Not provided"],
    ]);
  });

  it("puts related auctions after the Listing's content, without a landmark of its own", async () => {
    given();
    const page = await html();
    expect(page).not.toContain("<main");
    expect(page.indexOf('id="comments"')).toBeGreaterThan(-1);
    expect(page.indexOf('id="comments"')).toBeLessThan(page.indexOf('aria-label="Live Auctions"'));
  });

  it("is not found when the viewer may not see the Listing", async () => {
    mocks.view.mockResolvedValue(null);
    await expect(visit()).rejects.toThrow("not-found");
  });

  it.each([true, false])("names the seller without an email badge when emailVerified is %s", async (emailVerified) => {
    given({}, { seller: { name: "Sam Seller", emailVerified } });
    const page = await html();
    expect(page).toContain("Sam Seller");
    expect(page).not.toContain("Seller email");
  });

  it("shows the view's Bids and comments", async () => {
    const { createdAt: bidAt, ...bid } = makeBid({ amount: 43210, user: { name: "Bea Buyer" } });
    const { createdAt: commentAt, ...comment } = makeComment({ body: "Any rust on the sills?" });
    given({}, { bids: [{ ...bid, createdAt: new Date(bidAt) }], comments: [{ ...comment, createdAt: new Date(commentAt) }] });
    const page = await html();
    expect(page).toContain("43,210");
    expect(page).toContain("Any rust on the sills?");
  });

  it("offers exactly the related live Auctions in the view", async () => {
    const related = [
      makePublicListing({ id: "aaaaaaaaaaaaaaaaaaaaaaaa", year: 1967, make: "Ford", model: "Mustang", status: "LIVE" }),
      makePublicListing({ id: "bbbbbbbbbbbbbbbbbbbbbbbb", year: 1972, make: "Datsun", model: "240Z", status: "LIVE" }),
    ];
    given({}, { related });
    const page = await html();
    expect(page).toContain("1967 Ford Mustang");
    expect(page).toContain("1972 Datsun 240Z");
    expect(page).not.toContain("No other live auctions");
  });

  it.each(["buyer", "seller"] as const)("gives the %s of a Sold Auction exactly one link to the handoff", async (role) => {
    given(sold, { viewer: { id: role, emailVerified: true }, transaction: { role, href: `/account/shipments#transaction-${id}` } });
    expect((await html()).split("/account/shipments").length - 1).toBe(1);
  });

  it("keeps the Failed handoff link without asking the buyer to finish it", async () => {
    given({ ...sold, handoffFailedAt: new Date() }, { transaction: { role: "buyer", href: "/account/shipments" } });
    const page = await html();
    expect(page).toContain("/account/shipments");
    expect(page).not.toContain("Finish the Handoff");
  });

  it("offers Relisting on a Sold Listing only when the server grants it to the seller", async () => {
    const viewer = { id: "seller", emailVerified: true };
    given(sold, { viewer });
    expect(await html()).not.toContain("Relist Vehicle");
    given(sold, { viewer, relisting: null });
    expect(await html()).toContain("Relist Vehicle");
  });

  it("shows no handoff link to a viewer without transaction access", async () => {
    given(sold);
    expect(await html()).not.toContain("/account/shipments");
  });

  it("shows only the sections in the view", async () => {
    given({ status: "UPCOMING", reviewStatus: "PENDING" }, { sections: { statusBar: false, comments: false } });
    const hidden = await html();
    expect(hidden).not.toContain('id="comments"');
    expect(hidden).not.toContain('role="status"');
    expect(hidden).not.toContain("Start an Auction");

    given({ status: "UPCOMING", reviewStatus: "APPROVED" }, {
      viewer: { id: "seller", emailVerified: true },
      sections: { startForm: true, editor: makeSellerListing({ status: "UPCOMING", reviewStatus: "APPROVED" }) },
    });
    const shown = await html();
    expect(shown).toContain('id="comments"');
    expect(shown).toContain('role="status"');
    expect(shown).toContain("Start an Auction");
  });

  it("shows the Review panel with its note and, when given, the Review link", async () => {
    const review = { label: "Changes requested", copy: "What happens next.", note: "Please redact your address.", reviewHref: null } as const;
    given({}, { review });
    const seller = await html();
    for (const text of [review.label, review.copy, review.note]) expect(seller).toContain(text);
    expect(seller).not.toContain("/admin/listings/");
    given({}, { review: { ...review, reviewHref: `/admin/listings/${id}` } });
    expect(await html()).toContain(`href="/admin/listings/${id}"`);
  });

  it.each([
    [null, true],
    [{ id: "buyer", emailVerified: true }, false],
  ])("recognises viewer %j the same way in the Bids panel and the comments", async (viewer, prompted) => {
    given({}, { viewer });
    const page = await html();
    expect(page.includes("Sign In to Comment")).toBe(prompted);
    expect(page.includes("Your Bid")).toBe(!prompted);
  });

  it("shares only the view's public Listing with the Auction view", async () => {
    given({ reservePrice: 98765, reviewNote: "Private feedback", watchersIds: ["private-watcher"] });
    const { listing } = (await visit()).props;
    for (const field of ["reservePrice", "reviewNote", "watchersIds"]) expect(listing).not.toHaveProperty(field);
  });
});

it("replaces the seller’s start form with private guidance and never shows it publicly", async () => {
  const listing = { status: "UPCOMING", reviewStatus: "APPROVED" } as const;
  mocks.restrictions.mockResolvedValueOnce([{ scope: "selling", message: "Private explanation", id: "ref", end: null, cancelled: [] }]);
  given(listing, { viewer: { id: "seller", emailVerified: true }, sections: { startForm: true } });
  const restricted = await html();
  expect(restricted).toContain("Private explanation");
  expect(restricted).not.toContain("Start an Auction");
  given(listing);
  expect(await html()).not.toContain("Private explanation");
  expect(mocks.restrictions).toHaveBeenCalledExactlyOnceWith("seller");
});

it("explains a bidding restriction before the bidder can enter a bid", async () => {
  mocks.restrictions.mockResolvedValueOnce([{ scope: "bidding", message: "Private explanation", id: "ref", end: null, cancelled: [] }]);
  given({ auctionEndsAt: new Date(Date.now()+3600000), startingBid: 100, bidIncrement: 10 },
    { viewer: { id: "buyer", emailVerified: true } });
  const restricted = await html();
  expect(restricted).toContain("Private explanation");
  expect(restricted).not.toContain("Review Bid");
});
