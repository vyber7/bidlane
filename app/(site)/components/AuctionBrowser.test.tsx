// @vitest-environment jsdom

import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { auctionNow, makeBid, makePublicListing as makeListing } from "@/app/test/auction-fixtures";
import { installFakeRealtime, type FakeRealtime } from "@/server/realtime/testing";
import AuctionBrowser from "./AuctionBrowser";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
}));
const post = vi.hoisted(() => vi.fn(async () => ({ data: {} })));
vi.mock("@/app/hooks/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/hooks/api-client")>();
  return { ...actual, api: { ...actual.api, post } };
});
vi.mock("next-cloudinary", () => ({
  // eslint-disable-next-line @next/next/no-img-element -- Render a plain image without Cloudinary requests.
  CldImage: ({ crop, ...props }: ComponentProps<"img"> & { crop?: string }) => <img {...props} alt={props.alt} data-crop={crop} />,
}));

let realtime: FakeRealtime;
beforeEach(() => {
  post.mockClear();
  vi.useFakeTimers();
  vi.setSystemTime(auctionNow);
  window.history.replaceState(null, "", "/");
  realtime = installFakeRealtime();
});
afterEach(() => {
  cleanup();
  realtime.uninstall();
  vi.useRealTimers();
});

describe("inventory price announcements", () => {
  const porsche = makeListing({ id: "porsche", make: "Porsche", model: "911", currentBid: 12000 });
  const bmw = makeListing({ id: "bmw", make: "BMW", model: "M3", currentBid: 20000 });

  it("announces a card's price change through the browser's single status region", () => {
    const { container, rerender } = render(<AuctionBrowser listings={[porsche, bmw]} now={+auctionNow} />);
    const status = screen.getByRole("status", { name: "" });
    expect(container.querySelectorAll("[aria-live], [role='status']")).toHaveLength(1);
    expect(status.textContent).toBe("Live: 2 auctions found.");

    rerender(<AuctionBrowser listings={[{ ...porsche, currentBid: 15000 }, bmw]} now={+auctionNow} />);
    expect(status.textContent).toBe("2020 Porsche 911: Current bid $15,000.");
    expect(container.querySelectorAll("[aria-live], [role='status']")).toHaveLength(1);
  });

  it("returns to the result count when the filter changes", () => {
    const { rerender } = render(<AuctionBrowser listings={[porsche, bmw]} now={+auctionNow} />);
    rerender(<AuctionBrowser listings={[{ ...porsche, currentBid: 15000 }, bmw]} now={+auctionNow} />);
    act(() => { fireEvent.change(screen.getByRole("searchbox"), { target: { value: "BMW" } }); });
    expect(screen.getByRole("status", { name: "" }).textContent).toBe("Live: 1 auction found.");
  });
});

/** Each tab's label and count, read from the tab's label and count elements. */
const tabs = () => Object.fromEntries(screen.getAllByRole("tab").map((tab) => {
  const [label, count] = tab.children;
  return [label.textContent, Number(count.textContent)];
}));

describe("filing Auctions as they start and end", () => {
  const card = (name: string) => screen.queryByRole("heading", { name });
  /** Opens a tab. The mocked search params are read on render, so render again after navigating. */
  const open = (name: RegExp, rerender: () => void) => {
    act(() => { fireEvent.click(screen.getByRole("tab", { name })); });
    rerender();
  };
  const ended = (id: string, result: "SOLD" | "RESERVE_NOT_MET" = "SOLD") => act(() => {
    realtime.deliver(`listing:${id}`, "auction-ended", { auctionEndsAt: auctionNow.toISOString(), result });
  });

  it("moves an Auction that ends from the Live tab to Results, and both counts follow", () => {
    const live = makeListing({ id: "live", model: "Live 911", currentBid: 12000, reservePrice: 10000 });
    const other = makeListing({ id: "other", model: "Other 911", reservePrice: 10000 });
    const browser = () => <AuctionBrowser listings={[live, other]} now={+auctionNow} />;
    const { rerender } = render(browser());
    expect(tabs()["Live"]).toBe(2);
    expect(tabs()["Results"]).toBe(0);
    expect(card("2020 Porsche Live 911")).not.toBeNull();

    ended("live");
    expect(tabs()["Live"]).toBe(1);
    expect(tabs()["Results"]).toBe(1);
    expect(card("2020 Porsche Live 911")).toBeNull();
    expect(screen.getByRole("status", { name: "" }).textContent).toBe("Live: 1 auction found.");

    open(/Results/, () => rerender(browser()));
    expect(card("2020 Porsche Live 911")).not.toBeNull();
  });

  it("moves an Auction that starts from Coming Soon to Live", () => {
    const soon = makeListing({ id: "soon", model: "Soon Cayman", status: "UPCOMING", auctionStartsAt: null, auctionEndsAt: null });
    window.history.replaceState(null, "", "/?status=upcoming");
    const browser = () => <AuctionBrowser listings={[soon]} now={+auctionNow} />;
    const { rerender } = render(browser());
    expect(card("2020 Porsche Soon Cayman")).not.toBeNull();

    act(() => realtime.deliver("listing:soon", "auction-started", {
      auctionStartsAt: auctionNow.toISOString(),
      auctionEndsAt: new Date(+auctionNow + 3_600_000).toISOString(),
      startingBid: 10000,
      bidIncrement: 500,
    }));
    expect(tabs()["Coming Soon"]).toBe(0);
    expect(tabs()["Live"]).toBe(1);
    expect(card("2020 Porsche Soon Cayman")).toBeNull();

    open(/Live/, () => rerender(browser()));
    expect(card("2020 Porsche Soon Cayman")).not.toBeNull();
  });

  it("keeps a No Reserve Auction on the No Reserve tab when it ends", () => {
    const noReserve = makeListing({ id: "no-reserve", model: "Open 911", currentBid: 12000 });
    window.history.replaceState(null, "", "/?status=no_reserve");
    render(<AuctionBrowser listings={[noReserve]} now={+auctionNow} />);

    ended("no-reserve");
    expect(tabs()["No Reserve"]).toBe(1);
    expect(card("2020 Porsche Open 911")).not.toBeNull();
    expect(tabs()["Results"]).toBe(1);
  });

  it("keeps a Closing Auction on the Live tab until its Result is recorded", () => {
    const closing = makeListing({ id: "closing", model: "Closing 911", auctionEndsAt: new Date(+auctionNow + 1000) });
    render(<AuctionBrowser listings={[closing]} now={+auctionNow} />);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(tabs()["Live"]).toBe(1);
    expect(tabs()["Results"]).toBe(0);
    expect(card("2020 Porsche Closing 911")).not.toBeNull();
  });

  it("follows only Auctions whose group can still change, and still counts Results", () => {
    const sold = makeListing({ id: "sold", model: "Sold 911", status: "ENDED", result: "SOLD", currentBid: 12000 });
    const soon = makeListing({ id: "soon", model: "Soon Cayman", status: "UPCOMING", auctionStartsAt: null, auctionEndsAt: null });
    render(<AuctionBrowser listings={[sold, soon]} now={+auctionNow} />);
    expect(realtime.subscribed("listing:soon")).toBe(true);
    expect(realtime.subscribed("listing:sold")).toBe(false);
    expect(tabs()["Results"]).toBe(1);
  });

  it("follows a moving Auction in search results", () => {
    const live = makeListing({ id: "live", make: "BMW", model: "M3" });
    window.history.replaceState(null, "", "/?status=ended&q=BMW");
    render(<AuctionBrowser listings={[live]} now={+auctionNow} />);
    expect(card("2020 BMW M3")).toBeNull();

    ended("live");
    expect(card("2020 BMW M3")).not.toBeNull();
  });

  it("keeps a later page valid when an Auction leaves the tab", () => {
    const listings = Array.from({ length: 25 }, (_, index) =>
      makeListing({ id: `car-${String(index).padStart(2, "0")}`, model: `Car ${index}`, createdAt: new Date(+auctionNow - index) }));
    window.history.replaceState(null, "", "/?page=2");
    render(<AuctionBrowser listings={listings} now={+auctionNow} />);
    expect(screen.getByText("Page 2 of 2")).toBeDefined();

    ended("car-00");
    expect(screen.queryByText(/Page \d of \d/)).toBeNull();
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(24);
  });
});

describe("asking for Finalization", () => {
  const closing = makeListing({ id: "closing", model: "Closing 911", auctionEndsAt: new Date(+auctionNow + 1000) });

  it("does not ask for a Closing Auction that no card shows", () => {
    window.history.replaceState(null, "", "/?status=upcoming");
    render(<AuctionBrowser listings={[closing]} now={+auctionNow} />);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(post).not.toHaveBeenCalled();
  });

  it("asks once for a Closing Auction a card shows", () => {
    render(<AuctionBrowser listings={[closing]} now={+auctionNow} />);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith("/api/auction-finalize", { listingId: "closing" });
  });
});

describe("sorting by bid as bids arrive", () => {
  it("reorders the cards when a new bid lifts one past another", () => {
    const porsche = makeListing({ id: "porsche", make: "Porsche", model: "911", currentBid: 12000 });
    const bmw = makeListing({ id: "bmw", make: "BMW", model: "M3", currentBid: 20000 });
    window.history.replaceState(null, "", "/?sort=bid-high");
    render(<AuctionBrowser listings={[porsche, bmw]} now={+auctionNow} />);
    const order = () => screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
    expect(order()).toEqual(["2020 BMW M3", "2020 Porsche 911"]);

    act(() => realtime.deliver("listing:porsche", "new-bid", makeBid({ listingId: "porsche", amount: 25000 })));
    expect(order()).toEqual(["2020 Porsche 911", "2020 BMW M3"]);
  });
});
