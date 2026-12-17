import { beforeEach, describe, expect, it, vi } from "vitest";
import { savedSearchLimit } from "@/domain/auction/saved-search";

const mocks = vi.hoisted(() => ({ user: vi.fn(), list: vi.fn(), replace: vi.fn() }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/platform/native-repositories", () => ({
  withNativeTransaction: async (run: (tx: unknown) => Promise<unknown>) =>
    run({ savedSearches: { list: mocks.list, replace: mocks.replace } }),
}));
import { PATCH } from "./route";

const patch = (search: unknown, saved: unknown = true) => PATCH(new Request("http://localhost/api/account/saved-searches", {
  method: "PATCH", body: JSON.stringify({ userId: "other", search, saved }),
}));
const search = { query: "Porsche 911", noReserve: false };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: "buyer" });
  mocks.list.mockResolvedValue([]);
});

describe("saved searches", () => {
  it("requires a session", async () => {
    mocks.user.mockResolvedValue(null);
    expect((await patch(search)).status).toBe(401);
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("normalizes and deduplicates for the signed-in buyer, preserving No Reserve", async () => {
    expect(await (await patch({ ...search, query: " Porsche   911 " })).json()).toEqual({ searches: [search] });
    expect(mocks.replace).toHaveBeenCalledWith("buyer", [search]);
    mocks.list.mockResolvedValue([search]);
    await patch({ ...search, query: "porsche 911" });
    expect(mocks.replace).toHaveBeenCalledTimes(1);
    const noReserve = { ...search, noReserve: true };
    await patch(noReserve);
    expect(mocks.replace).toHaveBeenLastCalledWith("buyer", [noReserve, search]);
    await patch(search, false);
    expect(mocks.replace).toHaveBeenLastCalledWith("buyer", []);
  });

  it("rejects empty, invalid and overlong searches before writing", async () => {
    for (const query of ["  ", "a".repeat(101), {}, 0]) expect((await patch({ ...search, query })).status).toBe(400);
    expect((await patch(search, "false")).status).toBe(400);
    expect(mocks.list).not.toHaveBeenCalled();
    expect((await patch({ query: "", noReserve: true })).status).toBe(200);
  });

  it("allows removal and retries at the account limit", async () => {
    mocks.list.mockResolvedValue(Array.from({ length: savedSearchLimit }, (_, i) => ({ ...search, query: String(i) })));
    expect((await patch(search)).status).toBe(409);
    expect((await patch({ ...search, query: "1" })).status).toBe(200);
    expect(mocks.replace).not.toHaveBeenCalled();
    expect((await patch({ ...search, query: "1" }, false)).status).toBe(200);
  });
});
