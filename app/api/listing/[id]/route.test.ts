import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: vi.fn(), correct: vi.fn(), logError: vi.fn() }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/listing/listing-correction", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/server/listing/listing-correction")>(),
  correctListing: mocks.correct,
}));
vi.mock("@/server/platform/logger", () => ({ logger: { error: mocks.logError, warn: vi.fn() } }));
import { PATCH } from "./route";

const listingId = "abcdef0123456789abcdef01";
const url = `https://res.cloudinary.com/demo/image/upload/listing-${listingId}/detail.jpg`;
const data = { year: 2020, make: "Porsche", model: "911", miles: 100, location: "New York", description: "Updated description", reservePrice: null, vin: "", vehicleRecords: [], transmission: "Manual", drivetrain: "Rear-wheel drive", titleStatus: "Clean", serviceHistory: "Unknown", modifications: "None known", knownFlaws: "Paint chips", images: [url] };
const body = { revision: 3, data, coverImage: url };
const call = (payload: unknown, id = listingId) =>
  PATCH(new Request(`http://localhost/api/listing/${id}`, { method: "PATCH", body: JSON.stringify(payload) }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: "seller" });
  mocks.correct.mockResolvedValue({ ok: true, reviewStatus: "PENDING", reviewRevision: 4 });
});

describe("PATCH a Listing (Correction)", () => {
  it("sends the signed-in seller's full Listing through the Correction operation and returns the new Review state", async () => {
    const response = await call(body);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ saved: true, reviewStatus: "PENDING", reviewRevision: 4 });
    expect(mocks.correct).toHaveBeenCalledWith(
      { listingId, sellerId: "seller" },
      { revision: 3, data: expect.objectContaining({ make: "Porsche", images: [url] }), coverImage: url },
    );
  });

  it.each([
    ["not-found", 404, "Listing not found."],
    ["not-owner", 403, "Only the seller can edit this listing."],
    ["not-correctable", 409, "Listings cannot be edited after bidding opens."],
    ["stale", 409, "This listing changed. Reload before editing again."],
  ])("answers a %s refusal with %i", async (reason, status, error) => {
    mocks.correct.mockResolvedValue({ ok: false, reason });
    const response = await call(body);
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ error });
  });

  it("requires sign-in", async () => {
    mocks.user.mockResolvedValue(null);
    const response = await call(body);
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Please sign in." });
    expect(mocks.correct).not.toHaveBeenCalled();
  });

  it.each([
    ["an invalid Listing id", body, "bad"],
    ["a missing revision", { data, coverImage: url }, listingId],
    ["incomplete details", { revision: 3, data: { ...data, knownFlaws: " " } }, listingId],
    ["no photos", { revision: 3, data: { ...data, images: [] } }, listingId],
  ])("rejects %s before correcting", async (_, payload, id) => {
    expect((await call(payload, id)).status).toBe(400);
    expect(mocks.correct).not.toHaveBeenCalled();
  });

  it("logs an unexpected failure and answers with a retry message", async () => {
    const failure = new Error("database unavailable");
    mocks.correct.mockRejectedValue(failure);
    const response = await call(body);
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "Could not save your listing. Please try again." });
    expect(mocks.logError).toHaveBeenCalledWith("listing.edit_failed", failure, { listingId });
  });
});
