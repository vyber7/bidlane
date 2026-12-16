// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { listingAnalytics } from "@/domain/account/seller-analytics";
import { decodeListing } from "@/domain/listing/listing-codec";
import { makeListing } from "@/app/test/auction-fixtures";
import SellerAnalytics from "./SellerAnalytics";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/app/components/AuctionPhoto", () => ({ default: () => null }));
afterEach(cleanup);

const listings = [
  listingAnalytics(decodeListing(makeListing({
    id: "a", views: 1200, seenIds: ["reader", "buyer"], watchersIds: ["buyer"],
  }))),
  listingAnalytics(decodeListing(makeListing({
    id: "b", model: "Cayman", status: "ENDED", result: "SOLD", currentBid: 23000, views: 27, seenIds: ["buyer"],
  })), { count: 4, authors: ["buyer"] }),
];

it("ranks by the selected metric and refreshes without changing the selection", () => {
  render(<SellerAnalytics listings={listings} />);
  const firstRow = () => within(screen.getAllByRole("listitem")[0]);
  expect(screen.getByRole("button", { name: "Views 1,227" }).getAttribute("aria-pressed")).toBe("true");
  expect(firstRow().getByRole("link", { name: /911/ }).getAttribute("href")).toBe("/listing/a");
  fireEvent.click(screen.getByRole("button", { name: "Bids 4" }));
  expect(firstRow().getByRole("link", { name: /Cayman/ }).getAttribute("href")).toBe("/listing/b");
  fireEvent.click(screen.getByRole("button", { name: "Engagement 66.7%" }));
  expect(firstRow().getByText("1 of 1")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Refresh analytics" }));
  expect(refresh).toHaveBeenCalledOnce();
  expect(screen.getByRole("heading", { name: "Ranked by Engagement" })).toBeDefined();
});

it("recomputes totals for the Auction group and lets sellers clear an empty filter", () => {
  render(<SellerAnalytics listings={listings} />);
  const select = screen.getByRole("combobox");
  fireEvent.change(select, { target: { value: "live" } });
  expect(screen.getByRole("button", { name: "Views 1,200" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Engagement 50%" })).toBeDefined();
  expect(screen.queryByText(/Cayman/)).toBeNull();
  fireEvent.change(select, { target: { value: "upcoming" } });
  fireEvent.click(screen.getByRole("button", { name: "Show All Listings" }));
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
});

it("invites sellers without Listings to submit a vehicle", () => {
  render(<SellerAnalytics listings={[]} />);
  expect(screen.getByRole("link", { name: "Sell a Vehicle" }).getAttribute("href")).toBe("/submit-listing");
  expect(screen.queryByRole("group")).toBeNull();
});
