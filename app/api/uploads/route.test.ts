import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), listing: vi.fn(), quota: vi.fn(), save: vi.fn(), logError: vi.fn() }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/platform/native-repositories", () => ({ getNativeRepositories: () => ({ listingAuthoring: { find: mocks.listing } }) }));
vi.mock("@/server/quotas/quota-admission", async (importOriginal) => ({ ...await importOriginal<typeof import("@/server/quotas/quota-admission")>(), admitQuota: mocks.quota }));
vi.mock("@/server/uploads/server-upload", () => ({ saveUploadedFile: mocks.save }));
vi.mock("@/server/platform/logger", () => ({ logger: { error: mocks.logError } }));
import { GET, POST } from "./route";
import { uploadQuota } from "@/server/quotas/upload-quota";
import { MAX_UPLOAD_BODY_BYTES, MAX_UPLOAD_BYTES } from "@/domain/uploads/upload-policy";
const listingId = "abcdef0123456789abcdef01";
function request(size = 10, fields: Record<string, string | undefined> = { kind: "PHOTO" }) {
  const form = new FormData(); form.set("file", new File([new Uint8Array(size)], "photo.jpg"));
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) form.set(key, value);
  return new Request("http://localhost/api/uploads", { method: "POST", body: form });
}
beforeEach(() => { vi.clearAllMocks(); mocks.user.mockResolvedValue({ id: "seller" }); mocks.quota.mockResolvedValue({ admitted: true }); mocks.save.mockResolvedValue({ ok: true, url: "https://example.test/registered.jpg" }); mocks.listing.mockResolvedValue({ userId: "seller", status: "UPCOMING" }); });
describe("authenticated bounded uploader", () => {
  it("exposes the credential-free cutover policy", async () => {
    const response = await GET(new Request("http://localhost/api/uploads")); expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ policy: "authenticated-4mb-v1", maxBytes: 4_000_000 });
  });
  it("requires sign-in before parsing or consuming a quota", async () => {
    mocks.user.mockResolvedValue(null);
    expect((await POST(request())).status).toBe(401); expect(mocks.quota).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("accepts exactly 4 MB and binds the server-authenticated account", async () => {
    const response = await POST(request(MAX_UPLOAD_BYTES));
    expect(response.status).toBe(201); await expect(response.json()).resolves.toEqual({ url: "https://example.test/registered.jpg" });
    expect(mocks.save).toHaveBeenCalledWith({ userId: "seller", kind: "PHOTO", file: expect.any(File), listingId: undefined });
    expect(mocks.save.mock.calls[0][0].file.size).toBe(MAX_UPLOAD_BYTES);
  });
  it("rejects a file one byte above the cap before storage", async () => {
    expect((await POST(request(MAX_UPLOAD_BYTES + 1))).status).toBe(413); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("bounds streaming bodies even with a false Content-Length", async () => {
    const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(MAX_UPLOAD_BODY_BYTES + 1)); controller.close(); } });
    const req = new Request("http://localhost/api/uploads", { method: "POST", body: stream, duplex: "half", headers: { "content-type": "multipart/form-data; boundary=test", "content-length": "1" } } as RequestInit);
    expect((await POST(req)).status).toBe(413); expect(mocks.save).not.toHaveBeenCalled();
  });
  it.each([{ kind: "PHOTO", public_id: "attacker" }, { kind: "PHOTO", source: "https://internal.test" }, { kind: "PHOTO", userId: "victim" }, { kind: "RAW" }, { kind: "PROFILE", listingId }])("rejects upload parameter injection %j", async (fields) => {
    expect((await POST(request(10, fields))).status).toBe(400); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("rejects duplicate files and kind fields", async () => {
    for (const field of ["file", "kind"]) {
      const form = new FormData(); form.set("file", new File(["ok"], "photo.jpg")); form.set("kind", "PHOTO");
      form.append(field, "extra");
      expect((await POST(new Request("http://localhost", { method: "POST", body: form }))).status).toBe(400);
    }
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("charges the account's upload quota before reading the body, so a refused attempt is never read", async () => {
    mocks.quota.mockResolvedValueOnce({ admitted: false, retryAfter: 100 });
    const attempt = request();
    const response = await POST(attempt); expect(response.status).toBe(429); expect(response.headers.get("retry-after")).toBe("100");
    expect(mocks.quota).toHaveBeenCalledWith(uploadQuota, "seller");
    expect(attempt.bodyUsed).toBe(false);
    await expect(response.json()).resolves.toEqual({ error: "Upload limit reached. Please try again later." });
    const failure = new Error("DB unavailable");
    mocks.quota.mockRejectedValueOnce(failure);
    expect((await POST(request())).status).toBe(500); expect(mocks.logError).toHaveBeenCalledExactlyOnceWith("upload.request_failed", failure, undefined); expect(mocks.save).not.toHaveBeenCalled();
  });
  it.each([null, { userId: "other", status: "UPCOMING" }])("rejects unavailable or foreign listing context %j", async (listing) => {
    mocks.listing.mockResolvedValue(listing);
    expect((await POST(request(10, { kind: "RECORD", listingId }))).status).toBe(404); expect(mocks.save).not.toHaveBeenCalled();
  });
  it("refuses an upload once bidding opens with the same message as a Correction", async () => {
    mocks.listing.mockResolvedValue({ userId: "seller", status: "LIVE" });
    const response = await POST(request(10, { kind: "RECORD", listingId }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Listings cannot be edited after bidding opens." });
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it.each([
    [{ reason: "unconfigured" }, 503, "Uploads are temporarily unavailable."],
    [{ reason: "too-large" }, 413, "Choose a file no larger than 4\u00a0MB."],
    [{ reason: "unexpected-file" }, 400, "Upload a JPG, PNG, or WebP photo, or a PDF vehicle record, up to 4\u00a0MB."],
    [{ reason: "unreadable-file", kind: "PHOTO" }, 400, "Choose a valid JPG, PNG, or WebP photo."],
    [{ reason: "unreadable-file", kind: "RECORD" }, 400, "Choose a valid PDF, JPG, PNG, or WebP record."],
    [{ reason: "storage-failed" }, 503, "Couldn’t upload the file. Check your connection and try again."],
  ])("answers the storage refusal %j with %i", async (refusal, status, error) => {
    mocks.save.mockResolvedValue({ ok: false, ...refusal });
    const response = await POST(request());
    expect(response.status).toBe(status); await expect(response.json()).resolves.toEqual({ error });
  });
  it("refuses a body that is not a multipart form", async () => {
    const response = await POST(new Request("http://localhost/api/uploads", { method: "POST", body: "{}" }));
    expect(response.status).toBe(400); await expect(response.json()).resolves.toEqual({ error: "Choose a file to upload." });
  });
  it("permits an owned upcoming listing context", async () => {
    expect((await POST(request(10, { kind: "RECORD", listingId }))).status).toBe(201);
    expect(mocks.save.mock.calls[0][0]).toMatchObject({ userId: "seller", listingId, kind: "RECORD" });
  });
});
