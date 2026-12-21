// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import AccountLayout from "./layout";
import AccountLinks from "./components/AccountLinks";
import Profile from "./profile/page";
import Listings from "./listings/page";
import Analytics from "./analytics/page";
import BidsAndWins from "./bids-and-wins/page";
import Notifications from "./notifications/page";
import Shipments from "./shipments/page";

const mocks = vi.hoisted(() => ({
  getAccountUser: vi.fn(),
  restrictions: vi.fn(),
  reads: vi.fn(),
  pathname: "/account/profile",
}));

vi.mock("@/server/platform/native-repositories", () => ({
  getNativeRepositories: () => ({ marketplaceRegistrations: { find: async () => null }, drafts: { list: async () => [] }, sanctions: { current: mocks.restrictions } }),
  withNativeTransaction: () => { throw new Error("Unexpected native transaction in this test"); },
}));
vi.mock("@/server/queries/current-user", () => ({ getAccountUser: mocks.getAccountUser }));
vi.mock("@/server/platform/read-repositories", () => ({ getReadRepositories: mocks.reads }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./components/ProfileEditor", () => ({ default: () => null }));
vi.mock("./components/ListingsDashboard", () => ({ default: () => null }));
vi.mock("./components/BidsAndWinsDashboard", () => ({ default: () => null }));
vi.mock("./components/NotificationsCenter", () => ({ default: () => null }));
vi.mock("./components/ShipmentsDashboard", () => ({ default: () => null }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pathname = "/account/profile";
  mocks.getAccountUser.mockResolvedValue({
    id: "driver", name: "Alex Driver", email: "alex@example.com",
    image: null, createdAt: new Date("2026-10-14T12:00:00Z"), hasPassword: true,
  });
});

afterEach(cleanup);

describe("shared account layout", () => {
  it("renders one greeting, the account navigation, and the page content", async () => {
    render(await AccountLayout({ children: <h2>Account content</h2> }));

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Welcome Back, Alex." })).toBeTruthy();
    const navigation = screen.getByRole("navigation", { name: "Account" });
    expect(within(navigation).getAllByRole("link")).toHaveLength(6);
    expect(within(navigation).getByRole("link", { name: "Seller Analytics" }).getAttribute("href")).toBe("/account/analytics");
    expect(screen.getByRole("heading", { name: "Account content" })).toBeTruthy();
  });

  it("keeps the active navigation link in sync when the pathname changes", () => {
    const { rerender } = render(<AccountLinks />);
    expect(screen.getByRole("link", { name: "Profile" }).getAttribute("aria-current")).toBe("page");

    mocks.pathname = "/account/notifications";
    rerender(<AccountLinks />);

    expect(screen.getByRole("link", { name: "Profile" }).hasAttribute("aria-current")).toBe(false);
    expect(screen.getByRole("link", { name: "Notifications" }).getAttribute("aria-current")).toBe("page");
    mocks.pathname = "/account/shipments";
    rerender(<AccountLinks />);
    const purchases = screen.getByRole("link", { name: "Purchases & Sales" });
    expect(purchases.getAttribute("aria-current")).toBe("page");
    expect(purchases.getAttribute("href")).toBe("/account/shipments");
  });

  it("shows a shared sign-in fallback without exposing page content", async () => {
    mocks.getAccountUser.mockResolvedValue(null);
    render(await AccountLayout({ children: <h2>Private account data</h2> }));

    expect(screen.getByRole("link", { name: "Sign In" }).getAttribute("href")).toBe("/signin");
    expect(screen.queryByText("Private account data")).toBeNull();
  });
});

describe("account page authentication", () => {
  // The persistent layout must not be the only check before a page loads data.
  it.each([
    ["profile", () => Profile({ searchParams: Promise.resolve({}) })],
    ["listings", Listings],
    ["seller analytics", Analytics],
    ["bids and wins", BidsAndWins],
    ["notifications", () => Notifications({ searchParams: Promise.resolve({}) })],
    ["shipments", Shipments],
  ])("checks the user independently on %s", async (_name, page) => {
    mocks.getAccountUser.mockResolvedValue(null);

    expect(await page()).toBeNull();
    expect(mocks.reads).not.toHaveBeenCalled();
  });
});

it("shows the participant their restriction and a private contact reference", async () => {
  mocks.restrictions.mockResolvedValue([{ id: "abc", scope: "selling", end: null, message: "Contact support first", cancelled: ["Porsche"] }]);
  render(await Profile({ searchParams: Promise.resolve({}) }));
  expect(screen.getByText("Contact support first")).toBeTruthy();
  expect(screen.getByRole("link", {name:"Request review"}).getAttribute("href")).toBe("/contact#decision-abc");
  expect(screen.getByText(/Porsche/)).toBeTruthy();
});
