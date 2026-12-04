// @vitest-environment jsdom
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makePublicListing } from "@/app/test/auction-fixtures";
import { serializeListing } from "@/domain/utils/listing-serialization";
import type { PublicListing } from "@/domain/listing/listing-codec";

const mocks = vi.hoisted(() => ({ post: vi.fn(), toastError: vi.fn() }));
vi.mock("@/app/hooks/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/hooks/api-client")>();
  return { ...actual, api: { ...actual.api, post: mocks.post } };
});
vi.mock("react-hot-toast", () => ({ default: { error: mocks.toastError } }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("tab=watching"),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("next-cloudinary", () => ({
  // eslint-disable-next-line @next/next/no-img-element -- Render a plain image without Cloudinary requests.
  CldImage: ({ crop, ...props }: ComponentProps<"img"> & { crop?: string }) => <img {...props} alt={props.alt} data-crop={crop} />,
}));
vi.mock("@/app/account/components/AccountListingBox", () => ({
  default: ({ listing, onRemove }: { listing: { model: string }; onRemove?: () => void }) => <>
    <span>Row {listing.model}</span>
    {onRemove && <button type="button" onClick={onRemove}>Remove {listing.model}</button>}
  </>,
}));
import { installFakeRealtime, type FakeRealtime } from "@/server/realtime/testing";
import ListingBox from "@/app/components/ListingBox";
import ListingsDashboard from "@/app/account/components/ListingsDashboard";

type Deferred = { body: { listingId: string; watching: boolean }; resolve: () => void; reject: (error: unknown) => void };

let realtime: FakeRealtime;
let requests: Deferred[];
beforeEach(() => {
  vi.clearAllMocks();
  realtime = installFakeRealtime();
  requests = [];
  // Each Watchlist request waits until the test settles it, so ordering stays observable.
  mocks.post.mockImplementation((url: string, body: Deferred["body"]) => url !== "/api/update-watchlist"
    ? Promise.resolve({ data: {} })
    : new Promise((resolve, reject) => { requests.push({ body, resolve: () => resolve({ data: body }), reject }); }));
});
afterEach(() => {
  cleanup();
  realtime.uninstall();
});

const cayman = makePublicListing({ id: "cayman", model: "Cayman" });
const boxster = makePublicListing({ id: "boxster", model: "Boxster" });

function renderPage({ card = cayman, watchlist = [boxster] }: { card?: PublicListing; watchlist?: PublicListing[] } = {}) {
  render(<>
    <ListingBox listing={card} currentUserId="buyer" />
    <ListingsDashboard uploaded={[]} initialWatching={watchlist} currentUserId="buyer" />
  </>);
}

const cardToggle = () => screen.getByRole("button", { name: /^Watch 2020 Porsche/ });
const cardWatching = () => cardToggle().getAttribute("aria-pressed") === "true";
const watchRequests = () => mocks.post.mock.calls.filter(([url]) => url === "/api/update-watchlist").map(([, body]) => body);
const rows = () => screen.queryAllByText(/^Row /).map((row) => row.textContent);

async function settleAll() {
  await act(async () => {
    while (requests.length) {
      requests.shift()!.resolve();
      await Promise.resolve();
      await new Promise((done) => setTimeout(done, 0));
    }
  });
}

async function click(element: HTMLElement) {
  await act(async () => { fireEvent.click(element); });
}

describe("one Watchlist per signed-in user", () => {
  it("shows a Listing watched from its card on the Watchlist dashboard, and the reverse", async () => {
    renderPage();
    expect(cardWatching()).toBe(false);
    expect(rows()).toEqual(["Row Boxster"]);

    await click(cardToggle());
    expect(cardWatching()).toBe(true);
    expect(rows()).toEqual(["Row Cayman", "Row Boxster"]);
    await settleAll();

    await click(screen.getByRole("button", { name: "Remove Cayman" }));
    expect(cardWatching()).toBe(false);
    expect(rows()).toEqual(["Row Boxster"]);
    await settleAll();
    expect(watchRequests()).toEqual([
      { listingId: "cayman", watching: true },
      { listingId: "cayman", watching: false },
    ]);
  });

  it("settles rapid repeated toggles on the user's last choice, one request at a time", async () => {
    renderPage();
    for (let i = 0; i < 3; i++) await click(cardToggle());
    expect(cardWatching()).toBe(true);
    expect(requests).toHaveLength(1);

    await settleAll();
    const sent = watchRequests().map((body) => body.watching);
    expect(sent.at(-1)).toBe(true);
    expect(cardWatching()).toBe(true);
    expect(rows()).toEqual(["Row Cayman", "Row Boxster"]);
  });

  it("reverts a failed change in every view and tells the user", async () => {
    renderPage();
    await click(cardToggle());
    expect(rows()).toContain("Row Cayman");

    await act(async () => { requests.shift()!.reject(new Error("Network unavailable")); });
    expect(cardWatching()).toBe(false);
    expect(rows()).toEqual(["Row Boxster"]);
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
  });

  it("restores a removed Listing in every view on undo", async () => {
    renderPage({ card: boxster, watchlist: [cayman, { ...boxster, isWatching: true }] });
    expect(cardWatching()).toBe(true);

    await click(screen.getByRole("button", { name: "Remove Boxster" }));
    expect(cardWatching()).toBe(false);
    expect(rows()).toEqual(["Row Cayman"]);

    await click(screen.getByRole("button", { name: "Undo" }));
    expect(cardWatching()).toBe(true);
    expect(rows()).toEqual(["Row Cayman", "Row Boxster"]);
    await settleAll();
    expect(mocks.post).toHaveBeenLastCalledWith("/api/update-watchlist", { listingId: "boxster", watching: true });
  });

  it("applies a Watchlist change made in another tab to every view", () => {
    renderPage();
    act(() => realtime.deliver("user:buyer", "watching-update", { listing: serializeListing({ ...cayman, isWatching: true }), watching: true }));
    expect(cardWatching()).toBe(true);
    expect(rows()).toEqual(["Row Cayman", "Row Boxster"]);

    act(() => realtime.deliver("user:buyer", "watching-update", { listing: serializeListing(cayman), watching: false }));
    expect(cardWatching()).toBe(false);
    expect(rows()).toEqual(["Row Boxster"]);
  });

  it("subscribes to the user's channel once for the whole page", () => {
    renderPage();
    expect(realtime.listeners("user:buyer")).toBe(1);
  });

  it("does not flicker when the server echoes the user's own earlier change", async () => {
    renderPage();
    await click(cardToggle());
    await click(cardToggle());
    expect(cardWatching()).toBe(false);

    // The first request's echo arrives after the user already changed their mind.
    act(() => realtime.deliver("user:buyer", "watching-update", { listing: serializeListing(cayman), watching: true }));
    expect(cardWatching()).toBe(false);
    expect(rows()).toEqual(["Row Boxster"]);

    await settleAll();
    act(() => realtime.deliver("user:buyer", "watching-update", { listing: serializeListing(cayman), watching: false }));
    expect(cardWatching()).toBe(false);
    expect(watchRequests().at(-1)).toEqual({ listingId: "cayman", watching: false });
  });

  const update = (watching: boolean) => act(() => realtime.deliver("user:buyer", "watching-update", { listing: serializeListing({ ...cayman, isWatching: watching }), watching }));
  const respond = () => act(async () => { requests.shift()!.resolve(); });

  it("applies another tab's opposite change right after the user's own when the echo came before the response", async () => {
    renderPage();
    await click(cardToggle());
    update(true);
    expect(cardWatching()).toBe(true);
    await respond();
    expect(cardWatching()).toBe(true);

    update(false);
    expect(cardWatching()).toBe(false);
    expect(rows()).toEqual(["Row Boxster"]);
    expect(watchRequests()).toHaveLength(1);
  });

  it("applies another tab's opposite change right after the user's own when the echo came after the response", async () => {
    renderPage();
    await click(cardToggle());
    await respond();
    update(true);
    expect(cardWatching()).toBe(true);

    update(false);
    expect(cardWatching()).toBe(false);
    expect(rows()).toEqual(["Row Boxster"]);
  });

  it("applies another tab's opposite change when the user's own echo never arrives", async () => {
    renderPage();
    await click(cardToggle());
    await respond();
    update(false);
    expect(cardWatching()).toBe(false);
  });

  it("keeps another tab's change that arrives between the user's own echo and response", async () => {
    renderPage();
    await click(cardToggle());
    update(true);
    update(false);
    expect(cardWatching()).toBe(false);
    await respond();
    expect(cardWatching()).toBe(false);
    expect(watchRequests()).toHaveLength(1);
  });

  it("does not flicker when the echoes of rapid changes arrive after their responses", async () => {
    renderPage();
    await click(cardToggle());
    await click(cardToggle());
    await settleAll();
    update(true);
    expect(cardWatching()).toBe(false);
    update(false);
    expect(cardWatching()).toBe(false);
    update(true);
    expect(cardWatching()).toBe(true);
  });

  it("reverts a failed change to the last saved one after its late echo", async () => {
    renderPage({ card: { ...cayman, isWatching: true } });
    await click(cardToggle());
    await respond();
    await click(cardToggle());
    expect(cardWatching()).toBe(true);
    // The earlier change's echo, then nothing new: a failure reverts to it.
    update(false);
    expect(cardWatching()).toBe(true);
    await act(async () => { requests.shift()!.reject(new Error("Network unavailable")); });
    expect(cardWatching()).toBe(false);
  });

  it("asks a signed-out visitor to sign in instead of sending a request", async () => {
    render(<ListingBox listing={cayman} />);
    await click(cardToggle());
    expect(watchRequests()).toEqual([]);
    expect(mocks.toastError).toHaveBeenCalledWith("You need to be logged in!");
  });
});
