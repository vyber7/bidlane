import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { makeListing, makePublicListing, makeSellerListing } from "@/app/test/auction-fixtures";
import { decodeListing } from "@/domain/listing/listing-codec";
import type { Listing } from "@/domain/types/database";
import type { ListingPageView } from "@/server/queries/listing-page-view";

const mocks = vi.hoisted(() => ({ view: vi.fn(), user: vi.fn(), comments: vi.fn(), bids: vi.fn(), live: vi.fn(), seller: vi.fn() }));
vi.mock("@/server/queries/listing-page-view", () => ({ getListingPageView: mocks.view, findListingSnapshot: vi.fn() }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/queries/getComments", () => ({ default: mocks.comments }));
vi.mock("@/server/queries/getBids", () => ({ default: mocks.bids }));
vi.mock("@/server/queries/getLiveAuctions", () => ({ default: mocks.live }));
vi.mock("@/server/platform/read-repositories", () => ({ getReadRepositories: () => ({ sellers: { identity: mocks.seller } }) }));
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
    ...view,
    sections: { statusBar: true, comments: true, startForm: false, editor: null, ...sections },
  } satisfies ListingPageView);
}
const visit = () => ListingPage({ params: Promise.resolve({ id }) });
const html = async () => renderToStaticMarkup(await visit());

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue(null);
  mocks.comments.mockResolvedValue([]);
  mocks.bids.mockResolvedValue([]);
  mocks.live.mockResolvedValue([]);
  mocks.seller.mockResolvedValue({ name: "Seller" });
});

describe("the Listing page", () => {
  it("puts related auctions after the Listing's content, without a landmark of its own", async () => {
    given();
    const page = await html();
    expect(page).not.toContain("<main");
    expect(page.indexOf('id="comments"')).toBeGreaterThan(-1);
    expect(page.indexOf('id="comments"')).toBeLessThan(page.indexOf('aria-label="Live Auctions"'));
  });

  it("is not found, and fetches no activity, when the viewer may not see the Listing", async () => {
    mocks.view.mockResolvedValue(null);
    await expect(visit()).rejects.toThrow("not-found");
    for (const query of [mocks.comments, mocks.bids, mocks.seller]) expect(query).not.toHaveBeenCalled();
  });

  it.each(["buyer", "seller"] as const)("gives the %s of a Sold Auction exactly one link to the handoff", async (role) => {
    given(sold, { viewer: { id: role, emailVerified: true }, transaction: { role, href: `/account/shipments#transaction-${id}` } });
    expect((await html()).split("/account/shipments").length - 1).toBe(1);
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
    expect(page.includes("Your bid amount in dollars")).toBe(!prompted);
  });

  it("shares only the view's public Listing with the Auction view", async () => {
    given({ reservePrice: 98765, reviewNote: "Private feedback", watchersIds: ["private-watcher"] });
    const { listing } = (await visit()).props;
    for (const field of ["reservePrice", "reviewNote", "watchersIds"]) expect(listing).not.toHaveProperty(field);
  });
});
