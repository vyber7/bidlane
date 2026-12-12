// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { AuctionProvider } from "@/app/context/AuctionContext";
import { auctionNow, makePublicListing as makeListing } from "@/app/test/auction-fixtures";
import type { PublicListing } from "@/domain/listing/listing-codec";

const mocks = vi.hoisted(() => ({ post: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/hooks/api-client", async (importOriginal) => ({ ...await importOriginal<typeof import("@/app/hooks/api-client")>(), api: { post: mocks.post } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
import { installFakeRealtime } from "@/server/realtime/testing";

let uninstallRealtime = () => {};
beforeEach(() => { uninstallRealtime = installFakeRealtime().uninstall; });
afterEach(() => uninstallRealtime());
vi.mock("@/app/hooks/useWatchlist", () => ({
  default: () => ({ watching: false, isUpdating: false, toggle: vi.fn() }),
}));

import AuctionBar from "./AuctionBar";

function auction(listing: PublicListing, viewerId = "seller") {
  return createElement(AuctionProvider, {
    listing, viewerId, bids: [], comments: [],
  }, createElement(AuctionBar));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(auctionNow);
  vi.clearAllMocks();
  mocks.post.mockResolvedValue({ data: {} });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("auction expiry controls", () => {
  it("announces price and status changes while leaving countdown ticks quiet", () => {
    const listing = makeListing();
    const { rerender } = render(auction(listing));
    const liveRegion = screen.getByRole("status");
    expect(liveRegion.textContent).toContain("Live auction. Starting bid $10,000.");
    act(() => vi.advanceTimersByTime(1000));
    expect(liveRegion.textContent).toContain("Live auction. Starting bid $10,000.");
    rerender(auction({ ...listing, currentBid: 12000 }));
    expect(liveRegion.textContent).toContain("Current bid $12,000.");
    rerender(auction({ ...listing, currentBid: 12000, status: "ENDED", result: "SOLD" }));
    expect(liveRegion.textContent).toContain("Sold. Sold for $12,000.");
  });

  it.each(["seller", "buyer"])("leaves the handoff link to the page for the sold vehicle's %s", (user) => {
    render(auction(makeListing({ status: "ENDED", result: "SOLD", currentBid: 10000, highestBidderId: "buyer" }), user));
    expect(screen.queryByRole("link", { name: /details/i })).toBeNull();
  });

  it("enables the seller's retry button after finalization settles", async () => {
    await act(async () => {
      render(auction(makeListing({ auctionEndsAt: auctionNow })));
    });
    expect(screen.getByText("Closing")).toBeDefined();
    expect(screen.getByRole("button", { name: "Retry Finalization" })).toHaveProperty("disabled", false);
    mocks.post.mockClear();
    await act(async () => {
      screen.getByRole("button", { name: "Retry Finalization" }).click();
    });
    expect(mocks.post).toHaveBeenCalledWith("/api/auction-finalize", { listingId: makeListing().id });
  });

  it("offers the seller no ending control and skips finalization before expiry", () => {
    render(auction(makeListing()));
    expect(screen.queryByRole("button", { name: /Finaliz/ })).toBeNull();
    const guidance = screen.getByRole("button", { name: "About this auction" });
    expect(guidance.getAttribute("aria-describedby")).toBe(screen.getByText(/Your auction is live/).id);
    expect(mocks.post).not.toHaveBeenCalledWith("/api/auction-finalize", expect.anything());
  });

  it("shows a buyer the Closing message while keeping the price", async () => {
    await act(async () => {
      render(auction(makeListing({ auctionEndsAt: auctionNow, currentBid: 12000 }), "buyer"));
    });
    expect(screen.getByText("Closing")).toBeDefined();
    expect(screen.getByText("Finalizing results…")).toBeDefined();
    expect(screen.getByText("$12,000")).toBeDefined();
    expect(screen.queryByText(/Time left/)).toBeNull();
  });

  it.each([
    [{ result: "SOLD", currentBid: 12000 }, "Auction complete", "Sold. Sold for $12,000. Auction complete."],
    [{ result: "RESERVE_NOT_MET", currentBid: 9000 }, "Reserve not met", "Ended. Highest bid $9,000. Reserve not met."],
    [{ result: "RESERVE_NOT_MET", currentBid: null }, "No bids placed", "Ended. No bids placed."],
  ] as const)("shows and announces the result of an ended Auction %j", (overrides, note, announcement) => {
    render(auction(makeListing({ status: "ENDED", reservePrice: 20000, ...overrides }), "buyer"));
    expect(screen.getByText(note)).toBeDefined();
    expect(screen.getByRole("status").textContent).toBe(announcement);
  });

  it("invites a signed-out visitor to bid on an Open Auction", () => {
    render(createElement(AuctionProvider, { listing: makeListing(), bids: [], comments: [] }, createElement(AuctionBar)));
    expect(screen.getByRole("link", { name: "Place a Bid" })).toBeDefined();
  });

  it("uses the refreshed deadline for both the countdown and progress bar", () => {
    const listing = makeListing();
    const { rerender } = render(auction(listing));
    expect(screen.getByText("Time left: 1m : 0s")).toBeDefined();
    expect(screen.getByRole("progressbar", { name: "Auction closing progress" }).getAttribute("aria-valuenow")).toBe("50");
    act(() => vi.advanceTimersByTime(1000));
    rerender(auction({ ...listing, auctionEndsAt: new Date(Date.now() + 90000) }));
    expect(screen.getByText("Time left: 1m : 30s")).toBeDefined();
    expect(screen.getByRole("progressbar", { name: "Auction closing progress" }).getAttribute("aria-valuenow")).toBe("75");
  });

});

describe("auction status panel semantics", () => {
  it("exposes the Extension window as a progressbar with its current value", () => {
    render(auction(makeListing()));
    const progress = screen.getByRole("progressbar", { name: "Auction closing progress" });
    expect(progress.getAttribute("aria-valuemin")).toBe("0");
    expect(progress.getAttribute("aria-valuemax")).toBe("100");
    expect(progress.getAttribute("aria-valuenow")).toBe("50");
    expect(progress.getAttribute("aria-valuetext")).toBe("1m : 0s left");
  });

  it("shows no progressbar outside the Extension window", () => {
    render(auction(makeListing({ auctionEndsAt: new Date(auctionNow.getTime() + 3600000) })));
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("keeps decorative icons and the live dot out of accessible names", () => {
    const { container } = render(auction(makeListing({ commentsIds: [] }), "buyer"));
    expect(container.querySelectorAll("svg:not([aria-hidden='true'])")).toHaveLength(0);
    expect(screen.getByText("●").getAttribute("aria-hidden")).toBe("true");
  });

  it("names count links by their counts and announces comments only through the status line", () => {
    render(auction(makeListing(), "buyer"));
    const comments = screen.getByRole("link", { name: "0 comments" });
    expect(comments.getAttribute("aria-live")).toBeNull();
    expect(screen.getByRole("link", { name: "0 bids" })).toBeDefined();
  });
});

describe("auction bar quick actions", () => {
  it("follows the scheduled, live, Closing and ended Auction", () => {
    const listing = makeListing();
    const { rerender } = render(auction({ ...listing, status: "UPCOMING" }, "buyer"));
    expect(screen.getByText("Coming soon")).toBeDefined();
    expect(screen.queryByRole("link", { name: "Place a Bid" })).toBeNull();

    rerender(auction(listing, "buyer"));
    expect(screen.getByText("Live")).toBeDefined();
    expect(screen.getByText("Starting bid")).toBeDefined();
    expect(screen.getByText("$10,000")).toBeDefined();
    expect(screen.getByText("Time left: 1m : 0s")).toBeDefined();
    expect(screen.getByRole("link", { name: "Place a Bid" }).getAttribute("href")).toBe("#bids");

    const updated = { ...listing, currentBid: 12000, auctionEndsAt: new Date(Date.now() + 120000) };
    rerender(auction(updated, "buyer"));
    expect(screen.getByText("Current bid")).toBeDefined();
    expect(screen.getByText("$12,000")).toBeDefined();
    expect(screen.getByText("Time left: 2m : 0s")).toBeDefined();

    act(() => vi.advanceTimersByTime(120000));
    expect(screen.queryByRole("link", { name: "Place a Bid" })).toBeNull();
    expect(screen.getByText("Closing")).toBeDefined();
    expect(screen.getByText("Finalizing results…")).toBeDefined();

    rerender(auction({ ...updated, status: "ENDED", result: "SOLD" }, "buyer"));
    expect(screen.getByText("Sold")).toBeDefined();
    expect(screen.getByText("Auction complete")).toBeDefined();
  });

  it("lets sellers review bids without inviting them to bid on their own vehicle", () => {
    render(auction(makeListing()));
    expect(screen.getByRole("link", { name: "View Bids" }).getAttribute("href")).toBe("#bids");
    expect(screen.queryByRole("link", { name: "Place a Bid" })).toBeNull();
  });

  it.each([
    { auctionEndsAt: null },
    { startingBid: null },
    { bidIncrement: null },
    { currentBid: 2_147_483_647 },
  ])("does not offer a bid the bidding form cannot accept (%j)", (overrides) => {
    render(auction(makeListing(overrides), "buyer"));
    expect(screen.queryByRole("link", { name: "Place a Bid" })).toBeNull();
    expect(screen.getByText("No bidding")).toBeDefined();
    const guidance = screen.getByRole("button", { name: "About bidding availability" });
    expect(guidance.getAttribute("aria-describedby")).toBe(screen.getByText(/Bidding (is )?unavailable/).id);
  });

  it("explains a no-reserve Auction in a tooltip on the badge", () => {
    render(auction(makeListing({ reservePrice: null }), "buyer"));
    const info = screen.getByRole("button", { name: "About no reserve" });
    expect(document.getElementById(info.getAttribute("aria-describedby")!)?.getAttribute("role")).toBe("tooltip");
  });
});
