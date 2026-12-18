import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const mocks = vi.hoisted(() => ({ review: vi.fn(), redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/server/listing/listing-review", async (importOriginal) => ({ ...await importOriginal<typeof import("@/server/listing/listing-review")>(), getListingReview: mocks.review }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect, notFound: mocks.notFound }));
// Client islands are covered by their own tests; this page test checks the server-rendered summary.
vi.mock("@/app/listing/[id]/components/CoverImage", () => ({ default: () => null }));
vi.mock("@/app/listing/[id]/components/Gallery", () => ({ default: () => null }));
vi.mock("./ReviewForm", () => ({ default: () => null }));
import ReviewPage from "./page";
import { vehicleFactsIn } from "@/app/test/vehicle-facts";

const id = "abcdef0123456789abcdef01";

function listingReview(overrides: Record<string, unknown> = {}) {
  return {
    id, year: 1995, make: "Porsche", model: "911", miles: 123456, location: "Austin, TX",
    vin: null, reservePrice: 1250000, description: "Clean car.", images: [], coverImage: null,
    status: "UPCOMING", canReview: true, phase: "upcoming", reviewStatus: "PENDING", reviewRevision: 2, reviewNote: null, vehicleRecords: null,
    user: { name: "Seller", email: "seller@example.com" },
    reviews: [{ id: "r1", decision: "CHANGES_REQUESTED", reviewerName: "Admin", revision: 1, reason: null, createdAt: new Date("2026-11-24T23:30:00Z") }],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.notFound.mockImplementation(() => { throw new Error("not-found"); });
});

describe("admin listing review page", () => {
  it("explains why an administrator cannot review their own Upcoming Listing", async () => {
    mocks.review.mockResolvedValue({ ok: true, listing: listingReview({ canReview: false }) });
    const html = renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }));
    expect(html).toContain("Another administrator must review your listing.");
  });

  it.each([["upcoming", "Upcoming"], ["closing", "Closing"], ["unsold", "Unsold"]])("names the %s Auction phase in words", async (phase, label) => {
    mocks.review.mockResolvedValue({ ok: true, listing: listingReview({ phase }) });
    const text = renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) })).replace(/<[^>]+>/g, "");
    expect(text).toContain(`Awaiting review · ${label}`);
  });

  it("formats mileage, reserve, and review history times for people", async () => {
    mocks.review.mockResolvedValue({ ok: true, listing: listingReview() });
    const html = renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }));
    const text = html.replace(/<[^>]+>/g, "");
    expect(text).toContain("123,456 miles");
    expect(text).toContain("$1,250,000");
    expect(text).toContain("Nov 24, 2026, 11:30 PM UTC · Revision 1");
    expect(text).not.toContain("2026-11-24T23:30:00.000Z");
  });
  it("lists the same vehicle facts as the Listing page, with the Reserve after the VIN", async () => {
    mocks.review.mockResolvedValue({ ok: true, listing: listingReview({ miles: 42000, vin: "WP0ZZZ99ZTS392124", transmission: "Manual", drivetrain: "Rear-wheel drive", titleStatus: "Clean" }) });
    expect(vehicleFactsIn(renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) })))).toEqual([
      ["Year", "1995"],
      ["Make", "Porsche"],
      ["Model", "911"],
      ["Mileage", "42,000 miles"],
      ["Location", "Austin, TX"],
      ["VIN / chassis", "WP0ZZZ99ZTS392124"],
      ["Reserve", "$1,250,000"],
      ["Transmission", "Manual"],
      ["Drivetrain", "Rear-wheel drive"],
      ["Title status", "Clean"],
    ]);
  });

  it("reads a missing Reserve as no reserve and other missing optional facts as not provided", async () => {
    mocks.review.mockResolvedValue({ ok: true, listing: listingReview({ vin: "  ", reservePrice: null }) });
    expect(vehicleFactsIn(renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }))).slice(5)).toEqual([
      ["VIN / chassis", "Not provided"],
      ["Reserve", "No reserve"],
      ["Transmission", "Not provided"],
      ["Drivetrain", "Not provided"],
      ["Title status", "Not provided"],
    ]);
  });

  it.each([["signed-out", "redirect:/signin"], ["not-admin", "not-found"], ["not-found", "not-found"]])("answers a %s refusal with %s", async (reason, outcome) => {
    mocks.redirect.mockImplementation((path: string) => { throw new Error(`redirect:${path}`); });
    mocks.review.mockResolvedValue({ ok: false, reason });
    await expect(ReviewPage({ params: Promise.resolve({ id }) })).rejects.toThrow(outcome);
  });
});
