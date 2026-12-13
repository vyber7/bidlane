// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeListing } from "@/app/test/auction-fixtures";
import { installFakeRealtime, type FakeRealtime } from "@/server/realtime/testing";
import { buildBidSummaries } from "@/domain/account/bid-summaries";
import BidsAndWinsDashboard from "./BidsAndWinsDashboard";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
const post = vi.hoisted(() => vi.fn());
vi.mock("@/app/hooks/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/hooks/api-client")>();
  return { ...actual, api: { ...actual.api, post } };
});
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => router,
  usePathname: () => window.location.pathname,
}));

let realtime: FakeRealtime;
beforeEach(() => {
  router.refresh.mockReset();
  post.mockReset();
  post.mockResolvedValue({ data: {} });
  realtime = installFakeRealtime();
  window.history.replaceState(null, "", "/account/bids-and-wins");
});
afterEach(() => {
  cleanup();
  realtime.uninstall();
});

it("opens the Wins tab from a URL even when active bids exist", () => {
  window.history.replaceState(null, "", "/account/bids-and-wins?tab=wins");
  const bid = (listing: ReturnType<typeof makeListing>) => ({
    id: `bid-${listing.id}`, listingId: listing.id, userId: "buyer", amount: listing.currentBid ?? 0,
    createdAt: new Date("2026-10-14T00:10:00Z"), listing,
  });
  const bids = buildBidSummaries([
    bid(makeListing({ id: "active", model: "Cayman", currentBid: 40000, auctionEndsAt: new Date(Date.now() + 3_600_000) })),
    bid(makeListing({ id: "win", status: "ENDED", result: "SOLD", currentBid: 50000, reservePrice: 45000, highestBidderId: "buyer" })),
  ], "buyer");
  render(<BidsAndWinsDashboard bids={bids} currentUserId="buyer" />);

  const selected = screen.getByRole("tab", { name: "Wins 1", selected: true });
  expect(screen.getByRole("tabpanel").id).toBe(selected.getAttribute("aria-controls"));
  expect(screen.queryByRole("heading", { name: "2020 Porsche Cayman" })).toBeNull();
  expect(screen.getByText("Oct 14, 2026")).toBeDefined();
  expect(screen.getByText("Reserve met")).toBeDefined();
  expect(screen.getByRole("link", { name: "Complete Transaction" }).getAttribute("href")).toBe("/account/shipments#transaction-win");
});

describe("following Real-time updates", () => {
  const now = Date.now();
  const leading = () => buildBidSummaries([{
    id: "bid", listingId: "active", userId: "buyer", amount: 12000, createdAt: new Date(now - 60_000),
    listing: makeListing({
      id: "active", model: "Cayman", currentBid: 12000, highestBidderId: "buyer",
      auctionStartsAt: new Date(now - 3_600_000), auctionEndsAt: new Date(now + 3_600_000),
    }),
  }], "buyer");
  const tab = (name: RegExp) => screen.getByRole("tab", { name });
  const stat = (label: string) => screen.getByText(label, { selector: "div" }).parentElement!.textContent;
  const end = (result: "SOLD" | "RESERVE_NOT_MET") => act(() =>
    realtime.deliver("listing:active", "auction-ended", { auctionEndsAt: new Date(now).toISOString(), result }));

  it("moves an Auction I win from Active Bids to Wins, with its Complete Transaction link", () => {
    const bids = leading();
    const { rerender } = render(<BidsAndWinsDashboard bids={bids} currentUserId="buyer" />);
    expect(tab(/Active Bids 1/).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Leading", { selector: "span" })).toBeDefined();

    end("SOLD");
    expect(tab(/Active Bids 0/)).toBeDefined();
    expect(stat("Won value")).toContain("12,000");
    window.history.replaceState(null, "", "/account/bids-and-wins?tab=wins");
    rerender(<BidsAndWinsDashboard bids={bids} currentUserId="buyer" />);
    expect(tab(/Wins 1/).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("link", { name: "Complete Transaction" }).getAttribute("href")).toBe("/account/shipments#transaction-active");
  });

  it("moves an Auction that ends unsold from Active Bids to Past Bids", () => {
    render(<BidsAndWinsDashboard bids={leading()} currentUserId="buyer" />);
    end("RESERVE_NOT_MET");
    expect(tab(/Active Bids 0/)).toBeDefined();
    expect(tab(/Wins 0/)).toBeDefined();
    expect(tab(/Past Bids 1/)).toBeDefined();
  });

  it("keeps an Auction past its deadline under Active Bids until its Result is recorded", () => {
    const closing = buildBidSummaries([{
      id: "bid", listingId: "closing", userId: "buyer", amount: 12000, createdAt: new Date(now - 60_000),
      listing: makeListing({ id: "closing", currentBid: 12000, highestBidderId: "buyer", auctionEndsAt: new Date(now - 1000) }),
    }], "buyer");
    render(<BidsAndWinsDashboard bids={closing} currentUserId="buyer" />);
    expect(tab(/Active Bids 1/)).toBeDefined();
    expect(tab(/Past Bids 0/)).toBeDefined();
  });

  it("keeps an Auction under Active Bids when someone outbids me, and shows me as outbid", () => {
    render(<BidsAndWinsDashboard bids={leading()} currentUserId="buyer" />);
    act(() => realtime.deliver("listing:active", "new-bid", {
      id: "rival", listingId: "active", userId: "rival", amount: 12500, createdAt: new Date(now).toISOString(),
      user: { name: "Rival" },
    }));
    expect(tab(/Active Bids 1/)).toBeDefined();
    expect(screen.getByText("Outbid", { selector: "span" })).toBeDefined();
    expect(stat("Leading")).toBe("Leading0");
  });
});

describe("standing on first render and after Real-time updates", () => {
  const now = Date.now();
  // Each render uses its own Listing id, so the two never share an Auction view.
  const summaries = (listing: Partial<ReturnType<typeof makeListing>>, id = "car") => buildBidSummaries([{
    id: "bid", listingId: id, userId: "buyer", amount: 12000, createdAt: new Date("2026-10-14T00:10:00Z"),
    listing: makeListing({
      id, model: "Cayman", currentBid: 12000, highestBidderId: "buyer",
      auctionStartsAt: new Date(now - 3_600_000), auctionEndsAt: new Date(now + 3_600_000), ...listing,
    }),
  }], "buyer");
  const shown = () => {
    const tabs = screen.getAllByRole("tab").map((element) => element.textContent);
    const panel = screen.getByRole("tabpanel").textContent;
    const links = screen.queryAllByRole("link", { name: /Complete Transaction|View Auction/ }).map((link) => link.getAttribute("href"));
    return { tabs, panel, links };
  };
  const ended = (result: "SOLD" | "RESERVE_NOT_MET") => ({ status: "ENDED", result, auctionEndsAt: new Date(now) }) as const;

  it.each([
    ["live", "active", {}, null],
    ["won", "wins", ended("SOLD"), "SOLD"],
    ["past", "past", ended("RESERVE_NOT_MET"), "RESERVE_NOT_MET"],
  ] as const)("shows a %s Auction the same whether it loaded that way or got there while open", (_, tab, loaded, result) => {
    window.history.replaceState(null, "", `/account/bids-and-wins?tab=${tab}`);
    const first = render(<BidsAndWinsDashboard bids={summaries(loaded, `loaded-${tab}`)} currentUserId="buyer" />);
    const expected = shown();
    first.unmount();

    render(<BidsAndWinsDashboard bids={summaries({}, `followed-${tab}`)} currentUserId="buyer" />);
    if (result) act(() => realtime.deliver(`listing:followed-${tab}`, "auction-ended", { auctionEndsAt: new Date(now).toISOString(), result }));
    const actual = shown();
    expect({ ...actual, links: actual.links.map((href) => href?.replace("followed", "loaded")) }).toEqual(expected);
  });

  it("links a won Auction to its transaction handoff", () => {
    window.history.replaceState(null, "", "/account/bids-and-wins?tab=wins");
    render(<BidsAndWinsDashboard bids={summaries(ended("SOLD"))} currentUserId="buyer" />);
    expect(screen.getByRole("heading", { name: "2020 Porsche Cayman" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Complete Transaction" }).getAttribute("href")).toBe("/account/shipments#transaction-car");
  });
});

describe("one Auction view per Listing", () => {
  const now = Date.now();
  const summaries = (listing: Partial<ReturnType<typeof makeListing>>) => buildBidSummaries([{
    id: "bid", listingId: "active", userId: "buyer", amount: 12000, createdAt: new Date(now - 60_000),
    listing: makeListing({
      id: "active", model: "Cayman", currentBid: 12000, highestBidderId: "buyer",
      auctionStartsAt: new Date(now - 3_600_000), auctionEndsAt: new Date(now + 3_600_000), ...listing,
    }),
  }], "buyer");
  const tab = (name: RegExp) => screen.getByRole("tab", { name });

  it("requests Finalization once for a Closing Auction", () => {
    render(<BidsAndWinsDashboard bids={summaries({ auctionEndsAt: new Date(now - 1000) })} currentUserId="buyer" />);
    expect(post.mock.calls).toEqual([["/api/auction-finalize", { listingId: "active" }]]);
    expect(realtime.subscribed("listing:active")).toBe(true);
  });

  it("corrects a missed Real-time update from the next refresh without going back to older data", () => {
    const { rerender } = render(<BidsAndWinsDashboard bids={summaries({})} currentUserId="buyer" />);
    expect(tab(/Active Bids 1/)).toBeDefined();

    rerender(<BidsAndWinsDashboard bids={summaries({ status: "ENDED", result: "SOLD" })} currentUserId="buyer" />);
    expect(tab(/Wins 1/)).toBeDefined();

    // A refresh that started before the Auction ended does not move it back.
    rerender(<BidsAndWinsDashboard bids={summaries({})} currentUserId="buyer" />);
    expect(tab(/Active Bids 0/)).toBeDefined();
    expect(tab(/Wins 1/)).toBeDefined();
  });
});

describe("an Auction that ends on time with no Real-time update", () => {
  it.each([
    ["SOLD", /Wins 1/],
    ["RESERVE_NOT_MET", /Past Bids 1/],
  ] as const)("moves from Active Bids once the Finalization refresh shows it %s", async (result, filed) => {
    vi.useFakeTimers();
    try {
      const now = Date.now();
      const id = `on-time-${result}`;
      const summaries = (listing: Partial<ReturnType<typeof makeListing>>) => buildBidSummaries([{
        id: "bid", listingId: id, userId: "buyer", amount: 12000, createdAt: new Date(now - 60_000),
        listing: makeListing({
          id, model: "Cayman", currentBid: 12000, highestBidderId: "buyer",
          auctionStartsAt: new Date(now - 3_600_000), auctionEndsAt: new Date(now + 2_000), ...listing,
        }),
      }], "buyer");
      const { rerender } = render(<BidsAndWinsDashboard bids={summaries({})} currentUserId="buyer" />);
      expect(screen.getByRole("tab", { name: /Active Bids 1/ })).toBeDefined();

      // The deadline passes: the dashboard asks for Finalization, then refreshes.
      await act(() => vi.advanceTimersByTimeAsync(3_000));
      expect(post.mock.calls).toEqual([["/api/auction-finalize", { listingId: id }]]);
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(router.refresh).toHaveBeenCalledTimes(1);

      rerender(<BidsAndWinsDashboard bids={summaries({ status: "ENDED", result })} currentUserId="buyer" />);
      expect(screen.getByRole("tab", { name: /Active Bids 0/ })).toBeDefined();
      expect(screen.getByRole("tab", { name: filed })).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
