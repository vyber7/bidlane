// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RecentBid } from "@/domain/types";
import LatestBids from "./LatestBids";

vi.mock("next-cloudinary", () => ({
  // eslint-disable-next-line @next/next/no-img-element -- Test the selected cover without Cloudinary.
  CldImage: ({ src, onError }: { src: string; onError: () => void }) => <img src={src} alt="" onError={onError} />,
}));

afterEach(cleanup);

const bid: RecentBid = {
  id: "bid-1", amount: 12500, bidderName: "Alex",
  listingId: "porsche", auctionTitle: "2020 Porsche 911", coverImage: "/porsche.jpg",
};

describe("Latest Bids cover previews", () => {
  it("only loads a cover for the hovered bid and dismisses it on leave or Escape", () => {
    const { container } = render(<LatestBids bids={[
      bid,
      { ...bid, id: "bid-2", listingId: "bmw", auctionTitle: "2021 BMW M3", coverImage: "/bmw.jpg" },
    ]} />);
    const [first, second] = screen.getAllByRole("link");
    expect(container.querySelector("img")).toBeNull();
    fireEvent.pointerOver(first, { pointerType: "mouse" });
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/porsche.jpg");
    fireEvent.pointerOut(first);
    expect(container.querySelector("img")).toBeNull();
    fireEvent.pointerOver(second, { pointerType: "mouse" });
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/bmw.jpg");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(container.querySelector("img")).toBeNull();
  });

  it("supports keyboard focus and leaves touch taps free to follow the link", () => {
    const { container } = render(<LatestBids bids={[bid]} />);
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe("/listing/porsche");
    fireEvent.pointerOver(link, { pointerType: "touch" });
    expect(container.querySelector("img")).toBeNull();
    fireEvent.keyDown(document.body, { key: "Tab" });
    act(() => link.focus());
    expect(container.querySelector("img")).not.toBeNull();
    act(() => link.blur());
    expect(container.querySelector("img")).toBeNull();
  });

  it("keeps the auction link usable without a photo", () => {
    const { container } = render(<LatestBids bids={[{ ...bid, coverImage: null }]} />);
    const link = screen.getByRole("link");
    fireEvent.pointerOver(link, { pointerType: "mouse" });
    expect(container.querySelector("img")).toBeNull();
    expect(link.getAttribute("href")).toBe("/listing/porsche");
  });

  it("dismisses a preview if the cover fails to load", () => {
    const { container } = render(<LatestBids bids={[bid]} />);
    fireEvent.pointerOver(screen.getByRole("link"), { pointerType: "mouse" });
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
  });
});
