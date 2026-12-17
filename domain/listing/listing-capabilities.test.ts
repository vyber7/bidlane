import { handoffStatus, transactionCompletion } from "./transaction-completion";
import { describe, expect, it } from "vitest";
import type { Listing } from "@/domain/types/database";
import { auctionNow, makeListing } from "@/app/test/auction-fixtures";
import { decodeListing } from "./listing-codec";
import { canRelist, listingCapabilities, type Viewer } from "./listing-capabilities";

const now = auctionNow.getTime();

const phases = {
  upcoming: { status: "UPCOMING", auctionStartsAt: null, auctionEndsAt: null },
  open: {},
  closing: { auctionEndsAt: auctionNow, currentBid: 12000, highestBidderId: "buyer" },
  sold: { status: "ENDED", result: "SOLD", currentBid: 12000, highestBidderId: "buyer" },
  unsold: { status: "ENDED", result: "RESERVE_NOT_MET", currentBid: 9000, highestBidderId: "buyer", reservePrice: 20000 },
} satisfies Record<string, Partial<Listing>>;
type Phase = keyof typeof phases;

const viewers = {
  anonymous: null,
  other: { id: "other" },
  seller: { id: "seller" },
  admin: { id: "admin", role: "ADMIN" },
  buyer: { id: "buyer" },
} satisfies Record<string, Viewer>;
type ViewerName = keyof typeof viewers;

function capabilitiesOf(phase: Phase, viewer: ViewerName, overrides: Partial<Listing> = {}) {
  const listing = decodeListing(makeListing({ ...phases[phase], ...overrides }));
  return listingCapabilities(listing, viewers[viewer], now);
}

const allPhases = Object.keys(phases) as Phase[];
const allViewers = Object.keys(viewers) as ViewerName[];
const reviewStates = [null, "PENDING", "APPROVED", "CHANGES_REQUESTED"] as const;
const afterBiddingOpens = allPhases.filter((phase) => phase !== "upcoming");

it("only lets the seller Relist a Sold Auction after a Failed handoff with a distinct buyer", () => {
  const sold = decodeListing(makeListing(phases.sold));
  const failed = { ...sold, handoffFailedAt: auctionNow };
  expect(canRelist(sold, "seller")).toBe(false);
  expect(canRelist(failed, "seller")).toBe(true);
  for (const viewer of [null, "buyer", "other", "admin"]) expect(canRelist(failed, viewer)).toBe(false);
  for (const highestBidderId of [null, "seller"]) expect(canRelist({ ...failed, highestBidderId }, "seller")).toBe(false);
});

describe("listingCapabilities: start", () => {
  it("lets the seller start an Upcoming Auction with Approval", () => {
    expect(capabilitiesOf("upcoming", "seller", { reviewStatus: "APPROVED" }).start).toEqual({ allowed: true });
  });

  it.each([null, "PENDING", "CHANGES_REQUESTED"] as const)("refuses the seller while the Review state is %s", (reviewStatus) => {
    expect(capabilitiesOf("upcoming", "seller", { reviewStatus }).start).toEqual({ allowed: false, reason: "not-approved" });
  });

  it.each(["anonymous", "other", "admin", "buyer"] as const)("refuses %s, who is not the seller", (viewer) => {
    expect(capabilitiesOf("upcoming", viewer, { reviewStatus: "APPROVED" }).start).toEqual({ allowed: false, reason: "not-seller" });
  });

  it.each(afterBiddingOpens)("refuses the seller once the Auction is %s", (phase) => {
    expect(capabilitiesOf(phase, "seller", { reviewStatus: "APPROVED" }).start).toEqual({ allowed: false, reason: "not-upcoming" });
  });
});

describe("listingCapabilities: correct", () => {
  it("locks Corrections at the Scheduled start even while the Auction remains Upcoming", () => {
    const listing = decodeListing(makeListing({
      ...phases.upcoming, reviewStatus: "APPROVED", scheduleId: "schedule",
      auctionStartsAt: auctionNow, auctionEndsAt: new Date(now + 3_600_000),
    }));
    const canCorrect = (time: number) => listingCapabilities(listing, viewers.seller, time).correct.allowed;
    expect(canCorrect(now - 1)).toBe(true);
    expect(canCorrect(now)).toBe(false);
    expect(canCorrect(now + 60_000)).toBe(false);
  });

  it.each(reviewStates)("lets the seller correct an Upcoming Listing whose Review state is %s", (reviewStatus) => {
    expect(capabilitiesOf("upcoming", "seller", { reviewStatus }).correct).toEqual({ allowed: true });
  });

  it.each(["anonymous", "other", "admin", "buyer"] as const)("refuses %s, who is not the seller", (viewer) => {
    expect(capabilitiesOf("upcoming", viewer).correct).toEqual({ allowed: false, reason: "not-seller" });
  });

  it.each(afterBiddingOpens)("refuses the seller once the Auction is %s", (phase) => {
    expect(capabilitiesOf(phase, "seller").correct).toEqual({ allowed: false, reason: "not-upcoming" });
  });
});

describe("listingCapabilities: review", () => {
  it.each(reviewStates)("lets an administrator review an Upcoming Listing whose Review state is %s", (reviewStatus) => {
    expect(capabilitiesOf("upcoming", "admin", { reviewStatus }).review).toEqual({ allowed: true });
  });

  it.each(["anonymous", "other", "seller", "buyer"] as const)("refuses %s, who is not an administrator", (viewer) => {
    expect(capabilitiesOf("upcoming", viewer).review).toEqual({ allowed: false, reason: "not-admin" });
  });

  it.each(afterBiddingOpens)("refuses an administrator once the Auction is %s", (phase) => {
    expect(capabilitiesOf(phase, "admin", { reviewStatus: "APPROVED" }).review).toEqual({ allowed: false, reason: "not-upcoming" });
  });
});

describe("listingCapabilities: seeReviewStatus", () => {
  it.each(["seller", "admin"] as const)("shows %s the Review status of an Upcoming Listing", (viewer) => {
    expect(capabilitiesOf("upcoming", viewer).seeReviewStatus).toBe(true);
  });

  it.each(["anonymous", "other", "buyer"] as const)("hides the Review status from %s", (viewer) => {
    expect(capabilitiesOf("upcoming", viewer, { reviewStatus: "APPROVED" }).seeReviewStatus).toBe(false);
  });

  it.each(afterBiddingOpens)("hides the Review status from the seller once the Auction is %s", (phase) => {
    expect(capabilitiesOf(phase, "seller").seeReviewStatus).toBe(false);
  });
});

describe("listingCapabilities: transactionAccess", () => {
  it.each(allViewers)("preserves only participant reads and reporting after failure for %s", (viewer) => {
    const access = capabilitiesOf("sold", viewer, { handoffFailedAt: auctionNow, handoffFailureCategory: "other" }).transactionAccess;
    expect(access).toEqual(viewer === "buyer" || viewer === "seller"
      ? { role: viewer, canRead: true, canReport: true, canComplete: false }
      : null);
  });

  it("lets the winning buyer complete the transaction on a Sold Auction", () => {
    expect(capabilitiesOf("sold", "buyer").transactionAccess).toEqual({ role: "buyer", canRead: true, canReport: true, canComplete: true });
  });

  it("lets the seller complete the transaction on a Sold Auction with a buyer", () => {
    expect(capabilitiesOf("sold", "seller").transactionAccess).toEqual({ role: "seller", canRead: true, canReport: true, canComplete: true });
  });

  it("gives the seller no checklist when they are their own highest bidder", () => {
    expect(capabilitiesOf("sold", "seller", { highestBidderId: "seller" }).transactionAccess).toEqual({ role: "seller", canRead: false, canReport: false, canComplete: false });
  });

  it("gives the seller no checklist when a Sold Auction has no recorded buyer", () => {
    expect(capabilitiesOf("sold", "seller", { highestBidderId: null }).transactionAccess).toEqual({ role: "seller", canRead: false, canReport: false, canComplete: false });
  });

  it.each(["anonymous", "other", "admin"] as const)("offers %s nothing on a Sold Auction", (viewer) => {
    expect(capabilitiesOf("sold", viewer).transactionAccess).toBeNull();
  });

  it.each(["upcoming", "open", "closing", "unsold"] as const)("offers nobody a transaction while the Auction is %s", (phase) => {
    for (const viewer of allViewers) expect(capabilitiesOf(phase, viewer).transactionAccess).toBeNull();
  });
});

describe("listingCapabilities: view", () => {
  it.each(afterBiddingOpens)("shows a %s Auction to every viewer in every Review state", (phase) => {
    for (const reviewStatus of reviewStates)
      for (const viewer of allViewers) expect(capabilitiesOf(phase, viewer, { reviewStatus }).view).toBe(true);
  });

  it("shows an Approved Upcoming Listing to every viewer", () => {
    for (const viewer of allViewers) expect(capabilitiesOf("upcoming", viewer, { reviewStatus: "APPROVED" }).view).toBe(true);
  });

  it.each([null, "PENDING", "CHANGES_REQUESTED"] as const)("shows an Upcoming Listing in Review state %s only to its seller and administrators", (reviewStatus) => {
    const viewing = allViewers.filter((viewer) => capabilitiesOf("upcoming", viewer, { reviewStatus }).view);
    expect(viewing).toEqual(["seller", "admin"]);
  });
});

describe("listingCapabilities: group", () => {
  it.each([
    ["upcoming", "upcoming"],
    ["open", "live"],
    ["closing", "live"],
    ["sold", "results"],
    ["unsold", "results"],
  ] as const)("files a %s Auction under %s for every viewer", (phase, group) => {
    for (const viewer of allViewers) expect(capabilitiesOf(phase, viewer).group).toBe(group);
  });
});

describe("listingCapabilities: legacy Listings", () => {
  it("treats a Listing stored without a status or Review state as Upcoming and Awaiting review", () => {
    const stored: Partial<Listing> = makeListing(phases.upcoming);
    delete stored.status;
    delete stored.reviewStatus;
    const listing = decodeListing(stored);
    expect(listingCapabilities(listing, viewers.seller, now)).toEqual({
      start: { allowed: false, reason: "not-approved" },
      correct: { allowed: true },
      review: { allowed: false, reason: "not-admin" },
      view: true,
      seeReviewStatus: true,
      transactionAccess: null,
      group: "upcoming",
    });
  });
});

it("a Failed handoff supersedes Transaction complete without losing any Confirmation", () => {
  const listing = makeListing({
    ...phases.sold,
    paymentBuyerConfirmedAt: auctionNow, paymentSellerConfirmedAt: auctionNow,
    paperworkBuyerConfirmedAt: auctionNow, paperworkSellerConfirmedAt: auctionNow,
    pickupBuyerConfirmedAt: auctionNow, pickupSellerConfirmedAt: auctionNow,
  });
  const failed = { ...listing, handoffFailedAt: auctionNow, handoffFailureCategory: "paymentReversal" as const };
  expect(handoffStatus(listing)).toBe("complete");
  expect(handoffStatus(failed)).toBe("failed");
  expect(transactionCompletion(failed)).toEqual(transactionCompletion(listing));
  expect(handoffStatus({ ...listing, pickupBuyerConfirmedAt: null })).toBe("incomplete");
});
