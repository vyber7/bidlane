import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ upload: vi.fn(), destroy: vi.fn(), register: vi.fn(), warn: vi.fn() }));
vi.mock("./cloudinary", () => ({ default: { uploader: mocks } }));
vi.mock("@/server/platform/native-repositories", () => ({ getNativeRepositories: () => ({ assets: { register: mocks.register } }) }));
vi.mock("@/server/platform/logger", () => ({ logger: { warn: mocks.warn } }));
import { saveUploadedFile } from "./server-upload";
import { MAX_UPLOAD_BYTES } from "@/domain/uploads/upload-policy";
const input = { userId: "seller", kind: "PHOTO" as const, file: new File(["image bytes"], "image.jpg") };
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME", "demo"); vi.stubEnv("NEXT_PUBLIC_CLOUDINARY_API_KEY", "key"); vi.stubEnv("CLOUDINARY_API_SECRET", "secret");
  mocks.upload.mockImplementation(async (_, options) => ({ public_id: options.public_id, version: 1, format: "jpg", bytes: 11, resource_type: "image", type: "upload", secure_url: `https://res.cloudinary.com/demo/image/upload/v1/${options.public_id}.jpg` }));
  mocks.register.mockResolvedValue({}); mocks.destroy.mockResolvedValue({ result: "ok" });
});
afterEach(() => vi.unstubAllEnvs());
describe("trusted server upload", () => {
  it("signs server-chosen bytes/options and persists the canonical owner-bound result", async () => {
    const saved = await saveUploadedFile({ ...input, listingId: "listing" });
    const url = `https://res.cloudinary.com/demo/image/upload/v1/${mocks.upload.mock.calls[0][1].public_id}.jpg`;
    expect(saved).toEqual({ ok: true, url });
    const [data, options] = mocks.upload.mock.calls[0];
    expect(data).toBe(`data:application/octet-stream;base64,${Buffer.from("image bytes").toString("base64")}`);
    expect(options).toMatchObject({ resource_type: "image", type: "upload", overwrite: false, allowed_formats: ["jpg", "png", "webp"] });
    expect(options).not.toHaveProperty("upload_preset");
    expect(options.public_id).toMatch(/^bidlane\/seller\/photo\/[a-f0-9-]{36}$/);
    expect(mocks.register).toHaveBeenCalledWith({ id: options.public_id, userId: "seller", kind: "PHOTO", listingId: "listing", url, bytes: 11, format: "jpg" });
  });
  it("permits PDF only for vehicle records", async () => {
    await saveUploadedFile({ ...input, kind: "RECORD" });
    expect(mocks.upload.mock.calls[0][1].allowed_formats).toEqual(["jpg", "png", "webp", "pdf"]);
    await saveUploadedFile({ ...input, kind: "PROFILE" });
    expect(mocks.upload.mock.calls[1][1].allowed_formats).not.toContain("pdf");
  });
  it.each([0, MAX_UPLOAD_BYTES + 1])("rejects %s bytes before contacting Cloudinary", async (size) => {
    await expect(saveUploadedFile({ ...input, file: new File([new Uint8Array(size)], "image.jpg") })).resolves.toEqual({ ok: false, reason: "too-large" });
    expect(mocks.upload).not.toHaveBeenCalled(); expect(mocks.register).not.toHaveBeenCalled();
  });
  it.each([{ bytes: MAX_UPLOAD_BYTES + 1 }, { format: "svg" }, { resource_type: "raw" }, { secure_url: "https://evil.test/image.jpg" }, { public_id: "other" }])("rejects unexpected provider metadata and cleans up: %j", async (change) => {
    const upload = mocks.upload.getMockImplementation()!;
    mocks.upload.mockImplementation(async (...args) => ({ ...await upload(...args), ...change }));
    await expect(saveUploadedFile(input)).resolves.toEqual({ ok: false, reason: "unexpected-file" });
    expect(mocks.register).not.toHaveBeenCalled(); expect(mocks.destroy).toHaveBeenCalled();
  });
  it("does not return an unregistered URL on DB failure", async () => {
    mocks.register.mockRejectedValueOnce(new Error("secret database details"));
    await expect(saveUploadedFile(input)).resolves.toEqual({ ok: false, reason: "storage-failed" });
    expect(mocks.destroy).toHaveBeenCalledWith(expect.stringMatching(/^bidlane\/seller\/photo\//), { resource_type: "image", type: "upload", invalidate: true });
    expect(mocks.warn).toHaveBeenCalledExactlyOnceWith("upload.storage_failed", { name: "Error", http_code: undefined });
  });
  it.each([
    [{ http_code: 500, message: "secret provider details" }, { name: undefined, http_code: 500 }],
    [{ error: { name: "TimeoutError", http_code: 499, message: "secret provider details" } }, { name: "TimeoutError", http_code: 499 }],
    [null, { name: undefined, http_code: undefined }],
  ])("cleans up an uncertain provider failure, logging only its name and status: %j", async (failure, logged) => {
    mocks.upload.mockRejectedValueOnce(failure);
    await expect(saveUploadedFile(input)).resolves.toEqual({ ok: false, reason: "storage-failed" });
    expect(mocks.destroy).toHaveBeenCalled(); expect(mocks.register).not.toHaveBeenCalled();
    expect(mocks.warn).toHaveBeenCalledExactlyOnceWith("upload.storage_failed", logged);
  });
  it("returns a safe validation error when Cloudinary rejects the decoded format", async () => {
    mocks.upload.mockRejectedValueOnce({ http_code: 400, message: "private" });
    await expect(saveUploadedFile(input)).resolves.toEqual({ ok: false, reason: "unreadable-file", kind: "PHOTO" });
  });
  it("refuses before contacting Cloudinary when uploads are not configured", async () => {
    vi.stubEnv("CLOUDINARY_API_SECRET", "");
    await expect(saveUploadedFile(input)).resolves.toEqual({ ok: false, reason: "unconfigured" });
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
