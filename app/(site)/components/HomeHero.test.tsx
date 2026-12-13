// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { auctionNow, makePublicListing } from "@/app/test/auction-fixtures";
import { homeSpotlight } from "@/domain/auction/auction-inventory";
import { installFakeRealtime } from "@/server/realtime/testing";
import HomeHero from "./HomeHero";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next-cloudinary", () => ({
  // eslint-disable-next-line @next/next/no-img-element -- Inspect the selected cover without Cloudinary.
  CldImage: ({ src }: { src: string }) => <img src={src} alt="" />,
}));

function renderHero(...listings: ReturnType<typeof makePublicListing>[]) {
  const hero = document.createElement("div");
  hero.innerHTML = renderToStaticMarkup(<HomeHero spotlight={homeSpotlight(listings, +auctionNow)} />);
  return within(hero);
}

describe("homepage hero", () => {
  const upcoming = makePublicListing({ id: "next", model: "Cayman", status: "UPCOMING" });

  it("links to the featured auction, live inventory and the next car separately", () => {
    const hero = renderHero(makePublicListing({ id: "live" }), upcoming);
    expect(within(hero.getByRole("article")).getByText("Live")).toBeDefined();
    expect(hero.getByRole("link", { name: "2020 Porsche 911" }).getAttribute("href")).toBe("/listing/live");
    expect(hero.getByRole("link", { name: "Browse Live Auctions" }).getAttribute("href")).toBe("/?status=live#auctions");
    expect(hero.getByRole("link", { name: "2020 Porsche Cayman" }).getAttribute("href")).toBe("/listing/next");
    expect(hero.getByRole("link", { name: "Sign In to Watch" }).getAttribute("href")).toBe("/signin");
  });

  it.each([
    ["/cover.jpg", ["/first.jpg", "/cover.jpg"], "/cover.jpg"],
    [null, ["/first.jpg"], "/first.jpg"],
    [null, [], null],
  ] as const)("previews the next car on hover with cover %s and photos %j", (coverImage, images, expected) => {
    const realtime = installFakeRealtime();
    try {
      const live = makePublicListing({ id: "live", images: ["/live.jpg"], auctionEndsAt: new Date(Date.now() + 60000) });
      const next = { ...upcoming, coverImage, images: [...images] };
      const hero = render(<HomeHero spotlight={homeSpotlight([live, next], +auctionNow)} />);
      const link = hero.getByRole("link", { name: "2020 Porsche Cayman" });
      expect(link.querySelector("img")).toBeNull();
      fireEvent.pointerOver(link, { pointerType: "mouse" });
      expect(link.querySelector("img")?.getAttribute("src") ?? null).toBe(expected);
      fireEvent.keyDown(window, { key: "Escape" });
      expect(link.querySelector("img")).toBeNull();
      expect(link.getAttribute("href")).toBe("/listing/next");
    } finally {
      cleanup();
      realtime.uninstall();
    }
  });

  it("offers a single watch action when the upcoming car is featured", () => {
    const hero = renderHero(upcoming);
    expect(hero.getByRole("link", { name: "Explore Coming Soon" }).getAttribute("href")).toBe("/?status=upcoming#auctions");
    expect(hero.getByRole("link", { name: "Sign In to Watch" })).toBeDefined();
    expect(hero.queryByText("Coming next")).toBeNull();
  });

  it("invites a seller to list a car when the inventory is empty", () => {
    const hero = renderHero();
    expect(hero.getByRole("link").getAttribute("href")).toBe("/submit-listing");
    expect(hero.queryByRole("article")).toBeNull();
  });
});
