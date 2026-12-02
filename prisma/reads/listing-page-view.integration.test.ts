import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Long, ObjectId, type Document } from "mongodb";
import ConnectionString from "mongodb-connection-string-url";
import { createDatabaseV8, type DatabaseV8 } from "../v8/client";
import type { Listing } from "@/domain/types/database";
import type { ReviewLabel } from "@/domain/listing/listing-review-rules";
import { makeListing } from "@/app/test/auction-fixtures";

const state = vi.hoisted(() => ({ connection: undefined as DatabaseV8 | undefined }));
vi.mock("@/server/platform/prismadb-v8", () => ({
  getDatabaseV8: () => {
    if (!state.connection) throw new Error("Local read database is not initialized");
    return state.connection;
  },
}));
import { getListingPageView, type ListingPageView } from "@/server/queries/listing-page-view";

const url = process.env.NATIVE_TEST_DATABASE_URL;
const now = Date.now();
const hour = 3_600_000;

const sellerId = new ObjectId().toHexString();
const buyerId = new ObjectId().toHexString();
const adminId = new ObjectId().toHexString();

// The winning buyer is the highest bidder once bidding opens.
const viewers = {
  visitor: null,
  seller: { id: sellerId, role: "USER", emailVerified: new Date() },
  administrator: { id: adminId, role: "ADMIN", emailVerified: new Date() },
  "winning buyer": { id: buyerId, role: "USER", emailVerified: null },
} as const;
type ViewerName = keyof typeof viewers;

// One stored shape per Auction phase.
const phases = {
  upcoming: { status: "UPCOMING", result: null, auctionStartsAt: null, auctionEndsAt: null, currentBid: null, highestBidderId: null },
  open: { status: "LIVE", result: null, auctionStartsAt: new Date(now - hour), auctionEndsAt: new Date(now + hour), currentBid: 12000, highestBidderId: buyerId },
  closing: { status: "LIVE", result: null, auctionStartsAt: new Date(now - 2 * hour), auctionEndsAt: new Date(now - hour), currentBid: 12000, highestBidderId: buyerId },
  sold: { status: "ENDED", result: "SOLD", auctionStartsAt: new Date(now - 2 * hour), auctionEndsAt: new Date(now - hour), currentBid: 12000, highestBidderId: buyerId },
  unsold: { status: "ENDED", result: "RESERVE_NOT_MET", auctionStartsAt: new Date(now - 2 * hour), auctionEndsAt: new Date(now - hour), currentBid: 9000, highestBidderId: buyerId, reservePrice: 20000 },
} satisfies Record<string, Partial<Listing>>;
type Phase = keyof typeof phases;
type ReviewState = "PENDING" | "APPROVED" | "CHANGES_REQUESTED" | null;

/** What a viewer sees, in the terms the acceptance criteria use. */
function seen(view: ListingPageView | null) {
  if (!view) return "hidden";
  const { sections } = view;
  return {
    sections: [
      sections.statusBar && "status bar",
      sections.comments && "comments",
      sections.editor && "editor",
      sections.startForm && "start form",
    ].filter(Boolean),
    review: view.review && { label: view.review.label, reviewLink: Boolean(view.review.reviewHref) },
    transaction: view.transaction?.role ?? null,
  };
}

const publicSections = ["status bar", "comments"];
const nothingPrivate = { review: null, transaction: null };

describe.skipIf(!url)("the Listing page view", () => {
  let connection: DatabaseV8;

  beforeAll(async () => {
    const parsed = new ConnectionString(url!);
    if (
      parsed.hosts.length !== 1 ||
      !/^127\.0\.0\.1:\d+$/.test(parsed.hosts[0]) ||
      !/^\/bidlane_test_native_[a-z0-9_]+$/.test(parsed.pathname)
    )
      throw new Error("Listing page view tests require a loopback bidlane_test_native_ database");
    parsed.pathname += "_listing_page";
    connection = createDatabaseV8(parsed.toString());
    state.connection = connection;
    await connection.mongoClient.connect();
    await connection.database.dropDatabase();
  }, 30_000);

  beforeEach(async () => {
    await connection.database.collection("Listing").deleteMany({});
  });

  afterAll(async () => {
    if (!connection) return;
    await connection.database.dropDatabase();
    await connection.close();
    state.connection = undefined;
  }, 30_000);

  async function store(phase: Phase, reviewStatus: ReviewState, overrides: Partial<Listing> = {}) {
    const data = makeListing({
      id: new ObjectId().toHexString(),
      userId: sellerId,
      ...phases[phase],
      reviewStatus,
      ...overrides,
    });
    const { id, ...fields } = data;
    const document: Document = {
      ...fields,
      _id: new ObjectId(id),
      userId: new ObjectId(data.userId),
      highestBidderId: data.highestBidderId ? new ObjectId(data.highestBidderId) : null,
    };
    for (const key of ["year", "miles", "views", "reservePrice", "currentBid", "startingBid", "bidIncrement", "reviewRevision"] as const)
      if (data[key] != null) document[key] = Long.fromNumber(data[key]);
    for (const key of ["seenIds", "watchersIds", "biddersIds", "commentsIds", "commenterIds"] as const)
      document[key] = data[key].map((value) => new ObjectId(value));
    await connection.database.collection("Listing").insertOne(document);
    return id;
  }

  async function viewAs(viewer: ViewerName, phase: Phase, reviewStatus: ReviewState, overrides?: Partial<Listing>) {
    return getListingPageView(await store(phase, reviewStatus, overrides), viewers[viewer], now);
  }

  const panel = (label: ReviewLabel, reviewLink: boolean) => ({ label, reviewLink });
  it.each<[ViewerName, ReviewState, ReturnType<typeof seen>]>([
    // Before bidding opens only Approval makes a Listing public.
    ["visitor", null, "hidden"],
    ["visitor", "PENDING", "hidden"],
    ["visitor", "CHANGES_REQUESTED", "hidden"],
    ["visitor", "APPROVED", { sections: publicSections, ...nothingPrivate }],
    ["winning buyer", null, "hidden"],
    ["winning buyer", "PENDING", "hidden"],
    ["winning buyer", "CHANGES_REQUESTED", "hidden"],
    ["winning buyer", "APPROVED", { sections: publicSections, ...nothingPrivate }],
    // Sellers see their own Listing in any Review state, and may start it only with Approval.
    ["seller", null, { sections: ["editor"], review: panel("Awaiting review", false), transaction: null }],
    ["seller", "PENDING", { sections: ["editor"], review: panel("Awaiting review", false), transaction: null }],
    ["seller", "CHANGES_REQUESTED", { sections: ["editor"], review: panel("Changes requested", false), transaction: null }],
    ["seller", "APPROVED", { sections: [...publicSections, "editor", "start form"], review: panel("Approved", false), transaction: null }],
    // Administrators see any Listing with its Review status, and a link to review it.
    ["administrator", null, { sections: [], review: panel("Awaiting review", true), transaction: null }],
    ["administrator", "PENDING", { sections: [], review: panel("Awaiting review", true), transaction: null }],
    ["administrator", "CHANGES_REQUESTED", { sections: [], review: panel("Changes requested", true), transaction: null }],
    ["administrator", "APPROVED", { sections: publicSections, review: panel("Approved", true), transaction: null }],
  ])("shows a %s an Upcoming Listing in Review state %s", async (viewer, reviewStatus, expected) => {
    expect(seen(await viewAs(viewer, "upcoming", reviewStatus))).toEqual(expected);
  });

  const reviewStates = [null, "PENDING", "APPROVED", "CHANGES_REQUESTED"] as const;
  it.each((["open", "closing", "sold", "unsold"] as const).flatMap((phase) =>
    reviewStates.flatMap((reviewStatus) =>
      (Object.keys(viewers) as ViewerName[]).map((viewer) => [viewer, phase, reviewStatus] as const))))(
    "shows a %s the public sections of a %s Auction in Review state %s",
    async (viewer, phase, reviewStatus) => {
      // Only the participants of a Sold Auction get the handoff.
      const handoff = { seller: "seller", "winning buyer": "buyer", visitor: null, administrator: null }[viewer];
      expect(seen(await viewAs(viewer, phase, reviewStatus))).toEqual({
        sections: publicSections, review: null, transaction: phase === "sold" ? handoff : null,
      });
    },
  );

  it("hides a Listing that does not exist", async () => {
    expect(await getListingPageView(new ObjectId().toHexString(), viewers.administrator, now)).toBeNull();
  });

  it("explains the next step to the seller in the Review panel", async () => {
    const pending = await viewAs("seller", "upcoming", "CHANGES_REQUESTED", { reviewNote: "Please redact the address." });
    expect(pending?.review).toMatchObject({
      copy: "This listing is visible only to its seller and admins. Admin approval is required before buyers can see it or bidding can open.",
      note: "Please redact the address.",
    });
    const approved = await viewAs("seller", "upcoming", "APPROVED");
    expect(approved?.review?.copy).toBe("Your listing is public and the seller can start the auction. Changes will require another review.");
  });

  it("links the winning buyer to the transaction handoff for this Listing", async () => {
    const id = await store("sold", "APPROVED");
    const view = await getListingPageView(id, viewers["winning buyer"], now);
    expect(view?.transaction).toEqual({ role: "buyer", href: `/account/shipments#transaction-${id}` });
  });

  it("gives a seller whose Sold Auction has no distinct buyer no handoff", async () => {
    expect((await viewAs("seller", "sold", "APPROVED", { highestBidderId: null }))?.transaction).toBeNull();
  });

  it("recognises a signed-in buyer as the viewer of the whole page, including the Auction view", async () => {
    const view = await viewAs("winning buyer", "open", "APPROVED", { watchersIds: [buyerId] });
    expect(view?.viewer).toEqual({ id: buyerId, emailVerified: false });
    expect(view?.auction).toMatchObject({ isWatching: true });
    expect(view?.auction).not.toHaveProperty("watchersIds");
    expect((await viewAs("visitor", "open", "APPROVED"))?.viewer).toBeNull();
  });

  it("gives the editor the seller's Correction fields, and nobody else", async () => {
    const view = await viewAs("seller", "upcoming", "CHANGES_REQUESTED", { reservePrice: 98765, reviewNote: "Private feedback", reviewRevision: 3 });
    expect(view?.sections.editor).toMatchObject({ reservePrice: 98765, reviewNote: "Private feedback", reviewRevision: 3 });
    expect(view?.auction).not.toHaveProperty("reservePrice");
    expect(view?.auction).not.toHaveProperty("reviewNote");
  });
});
