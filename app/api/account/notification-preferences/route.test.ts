import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), update: vi.fn() }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/platform/native-repositories", () => ({ getNativeRepositories: () => ({ users: { updatePreferences: mocks.update } }) }));
vi.mock("@/server/platform/logger", () => ({ logger: { error: vi.fn() } }));
import { PATCH } from "./route";
const patch = (body: unknown) => PATCH(new Request("http://localhost/api/account/notification-preferences", { method: "PATCH", body: JSON.stringify(body) }));
beforeEach(() => { vi.clearAllMocks(); mocks.user.mockResolvedValue({ id: "buyer" }); mocks.update.mockResolvedValue({ outbidEmailsEnabled: false }); });
describe("email preferences", () => {
  it("requires a session", async () => { mocks.user.mockResolvedValue(null); const response = await patch({ outbidEmailsEnabled: false }); expect(response.status).toBe(401); await expect(response.json()).resolves.toEqual({ error: "Please sign in to continue." }); expect(mocks.update).not.toHaveBeenCalled(); });
  it("only updates the signed-in account and returns the saved preference", async () => {
    await expect((await patch({ outbidEmailsEnabled: false, userId: "someone-else" })).json()).resolves.toEqual({ outbidEmailsEnabled: false });
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith("buyer", { outbidEmailsEnabled: false });
  });
  it.each([{}, { outbidEmailsEnabled: "false" }, { outbidEmailsEnabled: null }, []])("rejects invalid settings %j", async (body) => { expect((await patch(body)).status).toBe(400); expect(mocks.update).not.toHaveBeenCalled(); });
  it.each([[{}, "Provide an email preference"], [{ outbidEmailsEnabled: 1 }, "Email preferences must be true or false"]])("explains why %j is invalid", async (body, error) => {
    await expect((await patch(body)).json()).resolves.toEqual({ error });
  });
  it("updates ending-soon emails independently", async () => {
    await patch({ endingSoonEmailsEnabled: false });
    expect(mocks.update).toHaveBeenCalledWith("buyer", { endingSoonEmailsEnabled: false });
    expect((await patch({ endingSoonEmailsEnabled: "false" })).status).toBe(400);
  });
  it.each(["reviewEmailsEnabled", "auctionStartEmailsEnabled", "auctionResultEmailsEnabled", "completionEmailsEnabled", "savedSearchEmailsEnabled"])("only accepts a boolean for %s", async (key) => {
    await patch({ [key]: false });
    expect(mocks.update).toHaveBeenCalledWith("buyer", { [key]: false });
    expect((await patch({ [key]: "false" })).status).toBe(400);
  });
  it("reports persistence failures", async () => { mocks.update.mockRejectedValueOnce(new Error("offline")); expect((await patch({ outbidEmailsEnabled: true })).status).toBe(500); });
});
