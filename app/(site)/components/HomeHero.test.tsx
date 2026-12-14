// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

describe("featured auction carousel", () => {
  const listings = ["911", "Boxster", "Cayman"].map((model, index) => makePublicListing({
    id: String(index), model, isFeatured: true, coverImage: `/${model}.jpg`,
  }));
  const spotlight = homeSpotlight(listings, +auctionNow);
  let realtime: ReturnType<typeof installFakeRealtime>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(auctionNow);
    realtime = installFakeRealtime();
  });

  afterEach(() => {
    cleanup();
    realtime.uninstall();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function setup() {
    const hero = render(<HomeHero spotlight={spotlight} />);
    const carousel = hero.getByRole("region", { name: "Featured auctions" });
    const currentLink = () => within(hero.getByRole("article")).getByRole("link");
    const button = (name: string) => within(carousel).getByRole("button", { name });
    return { ...hero, currentLink, button };
  }

  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it("wraps the controls in both directions and keeps only the current Listing interactive", () => {
    const { currentLink, button } = setup();
    expect(currentLink().getAttribute("href")).toBe("/listing/0");
    fireEvent.click(button("Previous featured auction"));
    expect(currentLink().textContent).toBe("2020 Porsche Cayman");
    const next = button("Next featured auction");
    fireEvent.click(next);
    expect(currentLink().textContent).toBe("2020 Porsche 911");
    fireEvent.keyDown(next, { key: "ArrowRight" });
    expect(currentLink().getAttribute("href")).toBe("/listing/1");
    fireEvent.keyDown(next, { key: "ArrowLeft" });
    expect(currentLink().getAttribute("href")).toBe("/listing/0");
  });

  it("advances every five seconds, starting a fresh interval after manual navigation", () => {
    const { currentLink, button } = setup();
    advance(4999);
    expect(currentLink().textContent).toBe("2020 Porsche 911");
    advance(1);
    expect(currentLink().textContent).toBe("2020 Porsche Boxster");
    advance(4000);
    fireEvent.click(button("Next featured auction"));
    advance(4999);
    expect(currentLink().textContent).toBe("2020 Porsche Cayman");
    advance(1);
    expect(currentLink().textContent).toBe("2020 Porsche 911");
    advance(5000);
    expect(currentLink().textContent).toBe("2020 Porsche Boxster");
  });

  it("reveals only the two arrows and pauses rotation on hover or keyboard focus", () => {
    const { currentLink, getAllByRole } = setup();
    const arrows = getAllByRole("button");
    expect(arrows).toHaveLength(2);
    const arrowsVisible = () => arrows.every((arrow) => arrow.classList.contains("pointer-events-auto"));
    expect(arrowsVisible()).toBe(false);
    fireEvent.pointerOver(currentLink(), { pointerType: "mouse" });
    expect(arrowsVisible()).toBe(true);
    advance(5000);
    expect(currentLink().textContent).toBe("2020 Porsche 911");
    fireEvent.pointerOut(currentLink(), { pointerType: "mouse" });
    expect(arrowsVisible()).toBe(false);
    fireEvent.keyDown(document.body, { key: "Tab" });
    act(() => arrows[0].focus());
    expect(arrowsVisible()).toBe(true);
    advance(5000);
    expect(currentLink().textContent).toBe("2020 Porsche 911");
    act(() => arrows[0].blur());
    expect(arrowsVisible()).toBe(false);
    advance(5000);
    expect(currentLink().textContent).toBe("2020 Porsche Boxster");
  });

  it("starts paused for reduced motion and still supports gallery swipes", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const { currentLink } = setup();
    const swipe = (x: number, y: number) => {
      const link = currentLink();
      fireEvent.touchStart(link, { touches: [{ clientX: 150, clientY: 150 }] });
      fireEvent.touchEnd(link, { changedTouches: [{ clientX: x, clientY: y }] });
    };
    advance(5000);
    swipe(120, 150);
    swipe(50, 300);
    expect(currentLink().textContent).toBe("2020 Porsche 911");
    swipe(50, 155);
    expect(currentLink().textContent).toBe("2020 Porsche Boxster");
    swipe(250, 155);
    expect(currentLink().textContent).toBe("2020 Porsche 911");
  });

  it("keeps the selected Listing across refreshes and removes controls for a single Auction", () => {
    const { currentLink, button, rerender, queryByRole } = setup();
    fireEvent.click(button("Next featured auction"));
    rerender(<HomeHero spotlight={homeSpotlight(listings.slice(1), +auctionNow)} />);
    expect(currentLink().textContent).toBe("2020 Porsche Boxster");
    advance(5000);
    expect(currentLink().textContent).toBe("2020 Porsche Cayman");
    advance(5000);
    expect(currentLink().textContent).toBe("2020 Porsche Boxster");
    rerender(<HomeHero spotlight={homeSpotlight(listings.slice(2), +auctionNow)} />);
    expect(queryByRole("button", { name: "Next featured auction" })).toBeNull();
    advance(5000);
    expect(currentLink().textContent).toBe("2020 Porsche Cayman");
  });
});
