import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: vi.fn(), correct: vi.fn(), }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/listing/listing-correction", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/server/listing/listing-correction")>(),
  correctListing: mocks.correct,
}));
import { PATCH } from "./route";

const listingId = "abcdef0123456789abcdef01";
const url = `https://res.cloudinary.com/demo/image/upload/listing-${listingId}/detail.jpg`;
const data = { year: 2020, make: "Porsche", model: "911", miles: 100, location: "New York", description: "Updated description", reservePrice: null, vin: "", vehicleRecords: [], transmission: "Manual", drivetrain: "Rear-wheel drive", titleStatus: "Clean", serviceHistory: "Unknown", modifications: "None known", knownFlaws: "Paint chips", images: [url] };
const correctionKey = "correction-key-0001";
const body = { revision: 3, correctionKey, data, coverImage: url };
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
      { revision: 3, correctionKey, data: expect.objectContaining({ make: "Porsche", images: [url] }), coverImage: url },
    );
  });

  it.each([
    ["not-found", 404, "Listing not found."],
    ["not-seller", 403, "Only the seller can edit this listing."],
    ["not-correctable", 409, "Listings cannot be edited after bidding opens."],
    ["stale", 409, "This listing changed. Reload before editing again."],
    ["key-reused", 409, "These changes don’t match the save you’re retrying. Reload this listing and try again."],
    ["file-not-uploaded", 400, "Use files uploaded through your BidLane account."],
    ["file-not-owned", 400, "Use files uploaded through your BidLane account for this purpose."],
    ["uploads-unavailable", 503, "Uploads are temporarily unavailable."],
  ])("answers a %s refusal with %i", async (reason, status, error) => {
    mocks.correct.mockResolvedValue({ ok: false, reason });
    const response = await call(body);
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ error });
  });

  it.each([
    ["an invalid Listing id", body, "bad"],
    ["a missing revision", { correctionKey, data, coverImage: url }, listingId],
    ["a missing correction key", { revision: 3, data, coverImage: url }, listingId],
    ["a malformed correction key", { ...body, correctionKey: "short" }, listingId],
    ["incomplete details", { revision: 3, correctionKey, data: { ...data, knownFlaws: " " } }, listingId],
    ["no photos", { revision: 3, correctionKey, data: { ...data, images: [] } }, listingId],
  ])("rejects %s before correcting", async (_, payload, id) => {
    expect((await call(payload, id)).status).toBe(400);
    expect(mocks.correct).not.toHaveBeenCalled();
  });
});
