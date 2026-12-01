import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeListing } from "@/app/test/auction-fixtures";
import { ApiRequestError } from "@/server/platform/api-request";
const mocks = vi.hoisted(() => ({ user: vi.fn(), submit: vi.fn() }));
vi.mock("@/server/platform/native-repositories", () => ({
  getNativeRepositories: () => { throw new Error("Unexpected native database access in this test"); },
  withNativeTransaction: () => { throw new Error("Unexpected native transaction in this test"); },
}));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/listing/listing-submission", () => ({ submitDraft: mocks.submit }));
vi.mock("@/server/platform/logger", () => ({ logger: { error: vi.fn() } }));
import { POST } from "./route";
const draftId = "abcdef0123456789abcdef01";
const request = (body: unknown) => new Request("http://localhost/api/new-listing", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); mocks.user.mockResolvedValue({ id: "seller" }); mocks.submit.mockResolvedValue({ id: "submitted" }); });
describe("Submission endpoint", () => {
  it("returns only the Listing ID when replaying a submitted Draft with accumulated private activity", async () => {
    const listing = { ...makeListing({ status: "LIVE", reservePrice: 98765, watchersIds: ["private-watcher"], seenIds: ["private-viewer"], reviewNote: "Private feedback" }), futureSecret: "secret" };
    mocks.submit.mockResolvedValueOnce(listing);
    const response = await POST(request({ draftId, revision: 3 }));
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ id: listing.id });
  });
  it("submits the authenticated owner’s saved Draft", async () => {
    const response = await POST(request({ draftId, revision: 3 }));
    expect(response.status).toBe(201); expect(mocks.submit).toHaveBeenCalledWith({ id: "seller" }, draftId, 3);
  });
  it("rejects listing data sent alongside a Draft", async () => {
    expect((await POST(request({ draftId, revision: 3, data: { make: "Unsaved data", userId: "other" } }))).status).toBe(400); expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("requires sign-in", async () => {
    mocks.user.mockResolvedValue(null);
    expect((await POST(request({ draftId, revision: 3 }))).status).toBe(401); expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("rejects listing data sent without a Draft", async () => {
    const data = { make: "Porsche", model: "911", year: "2020", miles: "0", location: "Miami, FL", description: "Serviced", images: ["https://res.cloudinary.com/demo/image/upload/car.jpg"] };
    expect((await POST(request({ data }))).status).toBe(400); expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("rejects malformed bodies", async () => {
    expect((await POST(request(null))).status).toBe(400);
    expect((await POST(new Request("http://localhost/api/new-listing", { method: "POST", body: "{" }))).status).toBe(400);
  });
  it("reports unexpected failures", async () => {
    mocks.submit.mockRejectedValueOnce(new Error("database unavailable")); expect((await POST(request({ draftId, revision: 3 }))).status).toBe(500);
  });
  it("requires a valid draft ID and revision", async () => {
    expect((await POST(request({ draftId, revision: 0 }))).status).toBe(400); expect(mocks.submit).not.toHaveBeenCalled();
  });
  it("passes Submission's retryable contention refusal through to the seller", async () => {
    const message = "The listing changed while submitting. Retry with the same draft.";
    mocks.submit.mockRejectedValueOnce(new ApiRequestError(503, message));
    const response = await POST(request({ draftId, revision: 3 }));
    expect(response.status).toBe(503); expect(await response.json()).toEqual({ error: message });
  });
});
