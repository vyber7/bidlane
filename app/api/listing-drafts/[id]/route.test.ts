import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), find: vi.fn(), error: vi.fn() }));
vi.mock("@/server/platform/native-repositories", () => ({ getNativeRepositories: () => { throw new Error("Unexpected native database access in this test"); } }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/listing/listing-submission", async (importOriginal) => ({ ...await importOriginal<typeof import("@/server/listing/listing-submission")>(), createDraft: mocks.create, updateDraft: mocks.update, deleteDraft: mocks.remove, getDraft: mocks.find }));
vi.mock("@/server/platform/logger", () => ({ logger: { error: mocks.error, warn: vi.fn() } }));
import { POST } from "../route";
import { GET, PATCH, DELETE } from "./route";
import { emptyDraftPayload } from "@/domain/schemas/listing-draft";
const id = "abcdef0123456789abcdef01";
const context = { params: Promise.resolve({ id }) };
const input = { id, saveKey: "78f24991-f096-4e39-9a61-0eb03d28f1b6", revision: 1, payload: emptyDraftPayload };
const request = (body: unknown = input) => new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) });
beforeEach(() => { vi.clearAllMocks(); mocks.user.mockResolvedValue({ id: "seller" }); mocks.create.mockResolvedValue({ ok: true, draft: { id, revision: 1 } }); mocks.update.mockResolvedValue({ ok: true, draft: { id, revision: 2 } }); mocks.remove.mockResolvedValue({ ok: true }); mocks.find.mockResolvedValue({ ok: true, draft: { id } }); });
describe("private draft APIs", () => {
  it.each([POST, (request: Request) => GET(request, context), (request: Request) => PATCH(request, context), (request: Request) => DELETE(request, context)])("requires authentication before any draft work", async (handler) => {
    mocks.user.mockResolvedValue(null);
    expect((await handler(request())).status).toBe(401);
    expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.find).not.toHaveBeenCalled(); expect(mocks.update).not.toHaveBeenCalled(); expect(mocks.remove).not.toHaveBeenCalled();
  });
  it("uses the session owner and discards forged ownership fields", async () => {
    expect((await POST(request({ ...input, userId: "other" }))).status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith("seller", { id, saveKey: input.saveKey, payload: emptyDraftPayload });
  });
  it("reads only the owner’s draft and prevents caching", async () => {
    const response = await GET(request(), context);
    expect(response.headers.get("cache-control")).toBe("no-store"); expect(mocks.find).toHaveBeenCalledWith("seller", id);
    await expect(response.json()).resolves.toEqual({ id });
    mocks.find.mockResolvedValue({ ok: false, reason: "not-found" }); expect((await GET(request(), context)).status).toBe(404);
  });
  it("accepts partial fields and incomplete record labels in a draft", async () => {
    const response = await POST(request({ ...input, payload: { ...emptyDraftPayload, details: { year: "bad input" }, vehicleRecords: [{ label: "", url: "https://res.cloudinary.com/demo/image/upload/receipt.pdf" }] } }));
    expect(response.status).toBe(201);
  });
  it.each([{ payload: null }, { payload: { ...emptyDraftPayload, images: ["javascript:alert(1)"] } }, { payload: { ...emptyDraftPayload, images: Array(21).fill("https://res.cloudinary.com/demo/image/upload/photo.jpg") } }, { payload: { ...emptyDraftPayload, details: { description: "a".repeat(10001) } } }, { payload: { ...emptyDraftPayload, photoChecklist: ["verified"] } }, { saveKey: "bad" }])("bounds storage and rejects unsafe content", async (change) => {
    expect((await POST(request({ ...input, ...change }))).status).toBe(400); expect(mocks.create).not.toHaveBeenCalled();
  });
  it("passes revision guards on updates and deletion", async () => {
    expect((await PATCH(request(), context)).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith("seller", id, { revision: 1, saveKey: input.saveKey, payload: emptyDraftPayload });
    expect((await DELETE(request({ revision: 1 }), context)).status).toBe(200);
    expect(mocks.remove).toHaveBeenCalledWith("seller", id, 1);
  });
  it("answers saved Drafts with their saved view", async () => {
    const created = await POST(request());
    expect(created.status).toBe(201); expect(created.headers.get("cache-control")).toBe("no-store");
    await expect(created.json()).resolves.toEqual({ id, revision: 1 });
    await expect((await PATCH(request(), context)).json()).resolves.toEqual({ id, revision: 2 });
    await expect((await DELETE(request({ revision: 1 }), context)).json()).resolves.toEqual({ deleted: true });
  });
  it.each([
    ["not-found", 404, "Draft not found."],
    ["deleted", 409, "This draft was deleted. Start a new draft from your account."],
    ["stale", 409, "This draft changed in another tab or device. Reload to see the latest saved version before editing again."],
    ["busy", 503, "Your draft could not be saved. Please try again."],
  ])("answers a %s create refusal with %i", async (reason, status, error) => {
    mocks.create.mockResolvedValue({ ok: false, reason });
    const response = await POST(request());
    expect(response.status).toBe(status); await expect(response.json()).resolves.toEqual({ error });
  });
  it.each([
    ["not-found", 404, "Draft not found."],
    ["submitted", 409, "This draft has already been submitted. Open the listing from your account."],
    ["stale", 409, "This draft changed in another tab or device. Reload to see the latest saved version before editing again."],
  ])("answers a %s update refusal with %i", async (reason, status, error) => {
    mocks.update.mockResolvedValue({ ok: false, reason });
    const response = await PATCH(request(), context);
    expect(response.status).toBe(status); await expect(response.json()).resolves.toEqual({ error });
  });
  it.each([
    ["not-found", 404, "Draft not found."],
    ["stale", 409, "This draft changed in another tab or device. Reload to see the latest saved version before editing again."],
  ])("answers a %s delete refusal with %i", async (reason, status, error) => {
    mocks.remove.mockResolvedValue({ ok: false, reason });
    const response = await DELETE(request({ revision: 1 }), context);
    expect(response.status).toBe(status); await expect(response.json()).resolves.toEqual({ error });
  });
  it.each([
    ["create", () => POST(request()), mocks.create, "Your draft could not be saved. Please try again."],
    ["read", () => GET(request(), context), mocks.find, "Could not update your draft. Please try again."],
    ["update", () => PATCH(request(), context), mocks.update, "Could not update your draft. Please try again."],
    ["delete", () => DELETE(request({ revision: 1 }), context), mocks.remove, "Could not update your draft. Please try again."],
  ] as const)("logs an unexpected %s failure with its error and answers 500", async (_name, call, command, message) => {
    const failure = new Error("database unavailable");
    command.mockRejectedValueOnce(failure);
    const response = await call();
    expect(response.status).toBe(500); await expect(response.json()).resolves.toEqual({ error: message });
    expect(mocks.error).toHaveBeenCalledWith(expect.any(String), failure, expect.objectContaining({ userId: "seller" }));
  });
});
