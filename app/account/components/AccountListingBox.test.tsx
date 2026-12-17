// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeSellerListing } from "@/app/test/auction-fixtures";
import { installFakeRealtime } from "@/server/realtime/testing";
import AccountListingBox from "./AccountListingBox";

const mocks = vi.hoisted(() => ({ post: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => mocks }));
vi.mock("@/app/hooks/api-client", async (original) => ({
  ...await original<typeof import("@/app/hooks/api-client")>(), api: { post: mocks.post },
}));

const listing = { ...makeSellerListing({ status: "ENDED", result: "RESERVE_NOT_MET" }), relisting: null };
beforeEach(() => {
  vi.clearAllMocks();
  return installFakeRealtime().uninstall;
});
afterEach(cleanup);

it("creates a private Draft from the source ID alone and shows a retry on failure", async () => {
  mocks.post.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({
    data: { draftId: "copy", publishedListingId: null, mediaSkipped: true },
  });
  render(<AccountListingBox listing={listing} uploaded currentUserId="seller" />);
  expect(screen.getByText("No bids placed")).toBeDefined();
  expect(screen.queryByText("No bids yet")).toBeNull();
  const button = screen.getByRole("button", { name: "Relist Vehicle" });
  await act(async () => { fireEvent.click(button); });
  expect(screen.getByRole("alert").textContent).toMatch(/try again/i);
  expect(mocks.push).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(button); });
  expect(mocks.post).toHaveBeenCalledWith(`/api/listing/${listing.id}/relist`, {});
  expect(mocks.push).toHaveBeenCalledWith("/submit-listing?draft=copy&mediaSkipped=1");
  expect(screen.getByRole("link", { name: "View Listing" }).getAttribute("href")).toBe(`/listing/${listing.id}`);
});

it("links directly to an existing Draft or the new Listing", () => {
  const row = (publishedListingId: string | null) => (
    <AccountListingBox listing={{ ...listing, relisting: { draftId: "draft", publishedListingId } }} uploaded currentUserId="seller" />
  );
  const { rerender } = render(row(null));
  expect(screen.getByRole("link", { name: "Resume Relisting" }).getAttribute("href")).toBe("/submit-listing?draft=draft");
  rerender(row("successor"));
  expect(screen.getByRole("link", { name: "View New Listing" }).getAttribute("href")).toBe("/listing/successor");
  expect(screen.queryByRole("button", { name: "Relist Vehicle" })).toBeNull();
});

it("offers Relisting in My Vehicles when the server authorizes a Sold Auction", () => {
  const sold = makeSellerListing({ status: "ENDED", result: "SOLD", highestBidderId: "buyer", currentBid: 12000 });
  render(<AccountListingBox listing={{ ...sold, relisting: null }} uploaded currentUserId="seller" />);
  expect(screen.getByRole("button", { name: "Relist Vehicle" })).toBeDefined();
});

it("keeps relisting out of the Watchlist and away from non-sellers and ineligible Sold Auctions", () => {
  const { rerender } = render(<AccountListingBox listing={listing} uploaded={false} currentUserId="seller" />);
  expect(screen.queryByText("Relist Vehicle")).toBeNull();
  rerender(<AccountListingBox listing={listing} uploaded currentUserId="other" />);
  expect(screen.queryByText("Relist Vehicle")).toBeNull();
  const sold = makeSellerListing({ id: "sold", status: "ENDED", result: "SOLD", highestBidderId: "buyer" });
  rerender(<AccountListingBox listing={sold} uploaded currentUserId="seller" />);
  expect(screen.queryByText("Relist Vehicle")).toBeNull();
  expect(screen.getByText("Complete Transaction")).toBeDefined();
});
