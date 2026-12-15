// @vitest-environment jsdom

import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import CoverImage from "./CoverImage";
import Gallery from "./Gallery";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));

const listingId = "abcdef0123456789abcdef01";
const uploadedUrl = `https://res.cloudinary.com/demo/image/upload/listing-${listingId}/new.jpg`;
const savedUrl = "https://res.cloudinary.com/demo/image/upload/saved.jpg";
const vehicleName = "2020 Porsche 911";

vi.mock("next-cloudinary", () => ({
  CldImage: ({ crop, ...props }: ComponentProps<"img"> & { crop?: string }) => (
    // eslint-disable-next-line @next/next/no-img-element -- Exercise image load events without Cloudinary requests.
    <img {...props} alt={props.alt} data-src={props.src} data-crop={crop} />
  ),

}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("gallery preview loading", () => {
  const imageUrls = [savedUrl, uploadedUrl, "https://res.cloudinary.com/demo/image/upload/third.jpg", "https://res.cloudinary.com/demo/image/upload/fourth.jpg"];
  const setup = () => {
    const view = render(<Gallery vehicleName={vehicleName} initialImages={imageUrls} />);
    const dialog = view.container.querySelector("dialog")!;
    dialog.showModal = vi.fn(() => dialog.setAttribute("open", ""));
    dialog.close = vi.fn(() => {
      dialog.removeAttribute("open");
      dialog.dispatchEvent(new Event("close"));
    });
    return { ...view, dialog };
  };

  it("waits for intent before fetching previews, then warms only the pointed-to photo", () => {
    const { dialog } = setup();
    expect(dialog.querySelectorAll("img")).toHaveLength(0);

    fireEvent.pointerEnter(photos()[2]);

    const warmed = dialog.querySelector("img")!;
    expect(dialog.querySelectorAll("img")).toHaveLength(1);
    expect(warmed.getAttribute("src")).toBe(imageUrls[2]);
    expect(warmed.getAttribute("loading")).toBe("eager");
    expect(warmed.getAttribute("fetchpriority")).toBe("low");

    fireEvent.focus(photos()[1]);
    expect(dialog.querySelectorAll("img")).toHaveLength(1);
    expect(dialog.querySelector("img")!.getAttribute("src")).toBe(imageUrls[1]);
  });

  it("uses the same 4:3 crop for the cover, thumbnails and expanded photos", () => {
    const { dialog } = setup();
    render(<CoverImage url={savedUrl} />);
    const thumbnail = within(photos()[0]).getByRole("img");
    fireEvent.click(photos()[0]);
    const preview = within(dialog).getByRole("img", { name: `${vehicleName}, photo 1` });

    for (const image of [screen.getByAltText("Vehicle cover photo"), thumbnail, preview]) {
      expect(image.getAttribute("data-crop")).toBe("fill");
      expect(Number(image.getAttribute("width")) / Number(image.getAttribute("height"))).toBe(4 / 3);
    }
  });

  it("prioritizes the selected photo and prefetches only its neighbors with matching responsive sizes", () => {
    const { dialog } = setup();
    fireEvent.click(photos()[1]);

    const selected = within(dialog).getByRole("img", { name: `${vehicleName}, photo 2` });
    const previews = Array.from(dialog.querySelectorAll("img"));
    expect(previews).toHaveLength(3);
    expect(selected.getAttribute("fetchpriority")).toBe("high");
    expect(selected.getAttribute("loading")).toBe("eager");
    expect(selected.getAttribute("sizes")).toContain("100vw");
    expect(previews.map((image) => image.getAttribute("src"))).toEqual(imageUrls.slice(0, 3));
    expect(previews.every((image) => image.getAttribute("sizes") === selected.getAttribute("sizes"))).toBe(true);

    const nextImage = previews[2];
    fireEvent.load(nextImage);
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));

    expect(within(dialog).getByRole("img", { name: `${vehicleName}, photo 3` })).toBe(nextImage);
    expect(nextImage.className).not.toContain("opacity-0");
    expect(nextImage.getAttribute("fetchpriority")).toBe("high");
    expect(Array.from(dialog.querySelectorAll("img")).map((image) => image.getAttribute("src"))).toEqual(imageUrls.slice(1, 4));
  });

  it("shows the cached thumbnail immediately and replaces it after the preview loads", () => {
    const { dialog } = setup();
    const thumbnail = within(photos()[0]).getByRole("img");
    Object.defineProperty(thumbnail, "currentSrc", { value: `${savedUrl}?thumbnail=320` });
    fireEvent.load(thumbnail);
    fireEvent.click(photos()[0]);

    const selected = within(dialog).getByRole("img", { name: `${vehicleName}, photo 1` });
    expect(dialog.querySelector('img[alt=""]')!.getAttribute("src")).toBe(`${savedUrl}?thumbnail=320`);
    expect(selected.className).toContain("opacity-0");
    fireEvent.load(selected);
    expect(selected.className).not.toContain("opacity-0");
    expect(dialog.querySelector(`img[src="${savedUrl}?thumbnail=320"]`)).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(dialog.querySelectorAll("img")).toHaveLength(0);
  });

  it("keeps the thumbnail visible when a full-size photo fails", () => {
    const { dialog } = setup();
    fireEvent.load(within(photos()[0]).getByRole("img"));
    fireEvent.click(photos()[0]);
    fireEvent.error(within(dialog).getByRole("img", { name: `${vehicleName}, photo 1` }));

    expect(within(dialog).getByRole("status").textContent).toContain("Showing thumbnail");
    expect(dialog.querySelector('img[alt=""]')!.getAttribute("src")).toBe(savedUrl);
  });

  it("wraps with the arrows, preserving focus and updating the counter and photo link", () => {
    const { dialog } = setup();
    fireEvent.click(photos()[2]);
    const counter = within(dialog).getByText("3 of 4");
    const next = within(dialog).getByRole("button", { name: "Next" });
    expect(counter.getAttribute("aria-live")).toBe("polite");
    expect(counter.getAttribute("aria-atomic")).toBe("true");
    next.focus();

    fireEvent.click(next);
    expect(counter.textContent).toBe("4 of 4");
    fireEvent.click(next);
    expect(counter.textContent).toBe("1 of 4");
    expect(window.location.search).toBe("?photo=1");
    expect(document.activeElement).toBe(next);
    expect(dialog.querySelector("[data-swipe-area]")?.getAttribute("data-direction")).toBe("next");
    expect(Array.from(dialog.querySelectorAll("img"), (img) => img.getAttribute("src"))).toEqual([
      imageUrls[0], imageUrls[1], imageUrls[3],
    ]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Previous" }));
    expect(counter.textContent).toBe("4 of 4");
    expect(window.location.search).toBe("?photo=4");
    expect(dialog.querySelector("[data-swipe-area]")?.getAttribute("data-direction")).toBe("previous");

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(window.location.search).toBe("");
  });
});

describe("gallery keyboard browsing", () => {
  it("moves between photos with ArrowLeft and ArrowRight in the full-screen view", () => {
    render(<Gallery vehicleName={vehicleName} initialImages={[savedUrl, uploadedUrl, "https://res.cloudinary.com/demo/image/upload/third.jpg"]} />);
    const dialog = document.querySelector("dialog")!;
    dialog.showModal = vi.fn(() => dialog.setAttribute("open", ""));
    fireEvent.click(photos()[1]);

    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(within(dialog).getByText("3 of 3")).toBeDefined();
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(within(dialog).getByText("1 of 3")).toBeDefined();
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expect(within(dialog).getByText("3 of 3")).toBeDefined();
  });

  it("moves between photos by swiping the preview, ignoring short and mostly vertical swipes", () => {
    render(<Gallery vehicleName={vehicleName} initialImages={[savedUrl, uploadedUrl, "https://res.cloudinary.com/demo/image/upload/third.jpg"]} />);
    const dialog = document.querySelector("dialog")!;
    dialog.showModal = vi.fn(() => dialog.setAttribute("open", ""));
    fireEvent.click(photos()[1]);
    const preview = within(dialog).getByRole("img", { name: `${vehicleName}, photo 2` }).closest("[data-swipe-area]")!;
    const swipe = (from: [number, number], to: [number, number]) => {
      fireEvent.touchStart(preview, { touches: [{ clientX: from[0], clientY: from[1] }] });
      fireEvent.touchEnd(preview, { changedTouches: [{ clientX: to[0], clientY: to[1] }] });
    };

    swipe([300, 200], [100, 210]);
    expect(within(dialog).getByText("3 of 3")).toBeDefined();
    swipe([300, 200], [100, 200]);
    expect(within(dialog).getByText("1 of 3")).toBeDefined();

    swipe([100, 200], [300, 190]);
    expect(within(dialog).getByText("3 of 3")).toBeDefined();

    swipe([100, 200], [300, 190]);
    expect(within(dialog).getByText("2 of 3")).toBeDefined();

    swipe([100, 200], [130, 200]);
    swipe([100, 100], [180, 400]);
    expect(within(dialog).getByText("2 of 3")).toBeDefined();
  });

  it("gives the icon-only controls accessible names", () => {
    render(<Gallery initialImages={[savedUrl, uploadedUrl]} />);
    const dialog = document.querySelector("dialog")!;
    dialog.showModal = vi.fn(() => dialog.setAttribute("open", ""));
    fireEvent.click(photos()[0]);
    for (const name of ["Close", "Previous", "Next"]) {
      const button = within(dialog).getByRole("button", { name });
      expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    }
  });

  it("only offers Close when the Listing has one photo", () => {
    render(<Gallery initialImages={[savedUrl]} />);
    const dialog = document.querySelector("dialog")!;
    dialog.showModal = vi.fn(() => dialog.setAttribute("open", ""));
    fireEvent.click(photos()[0]);
    expect(within(dialog).getAllByRole("button")).toEqual([within(dialog).getByRole("button", { name: "Close" })]);
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expect(within(dialog).getByText("1 of 1")).toBeDefined();
  });
});

const photos = () => screen.queryAllByRole("button", { name: /^View photo/ });

describe("gallery image data", () => {
  it.each([
    [[savedUrl], "1 photo"],
    [[savedUrl, uploadedUrl], "2 photos"],
  ])("counts %j as %s", (initialImages, label) => {
    render(<Gallery vehicleName={vehicleName} initialImages={initialImages} />);
    expect(screen.getByText(label)).toBeDefined();
  });

  it("renders all 20 photos without upload controls", () => {
    const images = Array.from({ length: 20 }, (_, i) => `https://res.cloudinary.com/demo/image/upload/photo-${i}.jpg`);
    render(<Gallery initialImages={images} />);
    expect(photos()).toHaveLength(20);
    expect(screen.getByText("20 photos")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /add/i })).toBeNull();
  });
  it("renders unique server photos immediately without another image-list request", () => {
    render(<Gallery vehicleName={vehicleName} initialImages={[savedUrl, savedUrl]} />);

    expect(photos()).toHaveLength(1);
    expect(screen.getByText("1 photo")).toBeTruthy();
    expect(screen.getByRole("img", { name: `${vehicleName}, photo 1` }).getAttribute("data-src")).toBe(savedUrl);
    expect(screen.queryByText("Loading images…")).toBeNull();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("uses refreshed server photos without keeping the previous prop values in state", () => {
    const { rerender } = render(<Gallery initialImages={[savedUrl]} />);
    const refreshedUrl = "https://res.cloudinary.com/demo/image/upload/refreshed.jpg";

    rerender(<Gallery initialImages={[refreshedUrl]} />);

    expect(photos()).toHaveLength(1);
    expect(screen.getByRole("img", { name: "Vehicle, photo 1" }).getAttribute("data-src")).toBe(refreshedUrl);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("shows an empty gallery immediately", () => {
    render(<Gallery initialImages={[]} />);

    expect(screen.getByText("No additional photos yet.")).toBeTruthy();
    expect(photos()).toHaveLength(0);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
