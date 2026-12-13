// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { auctionNow, makeBid, makePublicListing } from "@/app/test/auction-fixtures";
import { installFakeRealtime, type FakeRealtime } from "@/server/realtime/testing";
import SideListingBox from "./SideListingBox";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

let realtime: FakeRealtime;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(auctionNow);
  realtime = installFakeRealtime();
});

afterEach(() => {
  cleanup();
  realtime.uninstall();
  vi.useRealTimers();
});

it("links the cover photo to the Listing and follows bids and Extensions", () => {
  const auction = makePublicListing({ reservePrice: 12500 });
  render(<SideListingBox auction={auction} />);
  const link = screen.getByRole("link", { name: /2020 Porsche 911/ });
  expect(link.getAttribute("href")).toBe(`/listing/${auction.id}`);
  expect(screen.getByRole("img", { name: "2020 Porsche 911" })).toBeDefined();
  expect(screen.getByText("Starting bid")).toBeDefined();
  expect(screen.getByText("$10,000")).toBeDefined();
  expect(link.textContent).toContain("1m : 0s");

  act(() => {
    realtime.deliver(`listing:${auction.id}`, "new-bid", makeBid({ amount: 12500, isReserveMet: true }));
    realtime.deliver(`listing:${auction.id}`, "new-end-time", { newEndTime: new Date(Date.now() + 120000).toISOString() });
    vi.advanceTimersByTime(1000);
  });
  expect(screen.getByText("Current bid")).toBeDefined();
  expect(screen.getByText("$12,500")).toBeDefined();
  expect(screen.getByText("Reserve met")).toBeDefined();
  expect(link.textContent).toContain("1m : 59s");
});

it("keeps Recently Sold cards static", () => {
  const auction = makePublicListing({ status: "ENDED", result: "SOLD", currentBid: 18000 });
  render(<SideListingBox auction={auction} />);
  expect(screen.getByRole("img", { name: "2020 Porsche 911" })).toBeDefined();
  expect(screen.getByText("Sold for")).toBeDefined();
  expect(screen.getByText("$18,000")).toBeDefined();
  expect(screen.getByText("No reserve")).toBeDefined();
  expect(realtime.everSubscribed()).toBe(false);
});
