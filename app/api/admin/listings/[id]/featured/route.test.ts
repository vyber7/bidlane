import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: vi.fn(), setFeatured: vi.fn() }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/platform/native-repositories", () => ({
  getNativeRepositories: () => ({ listingAuthoring: { setFeatured: mocks.setFeatured } }),
}));
import { PATCH } from "./route";

const id = "abcdef0123456789abcdef01";
const save = (body: unknown, listingId = id) => PATCH(
  new Request(`http://localhost/api/admin/listings/${listingId}/featured`, { method: "PATCH", body: JSON.stringify(body) }),
  { params: Promise.resolve({ id: listingId }) },
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: "admin", role: "ADMIN" });
  mocks.setFeatured.mockResolvedValue(true);
});

describe("featured auctions", () => {
  it.each([[null, 401], [{ role: "USER" }, 403]])("refuses unauthorized writes from %j", async (user, status) => {
    mocks.user.mockResolvedValue(user);
    expect((await save({ isFeatured: true })).status).toBe(status);
    expect(mocks.setFeatured).not.toHaveBeenCalled();
  });

  it("requires a valid listing ID and an explicit boolean", async () => {
    expect((await save({ isFeatured: true }, "invalid")).status).toBe(400);
    for (const body of [{}, { isFeatured: "false" }, { isFeatured: true, status: "LIVE" }]) {
      expect((await save(body)).status).toBe(400);
    }
    expect(mocks.setFeatured).not.toHaveBeenCalled();
  });

  it.each([true, false])("sets the featured flag to %s", async (isFeatured) => {
    const response = await save({ isFeatured });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ isFeatured });
    expect(mocks.setFeatured).toHaveBeenCalledWith(id, isFeatured, expect.any(Date));
  });

  it("refuses a missing or no longer public listing", async () => {
    mocks.setFeatured.mockResolvedValue(false);
    expect((await save({ isFeatured: true })).status).toBe(404);
  });
});
