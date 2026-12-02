import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ findOwned: vi.fn() }));
vi.mock("@/server/platform/native-repositories", () => ({ getNativeRepositories: () => ({ assets: mocks }) }));
import { checkOwnedAssets, checkListingAssets } from "./uploaded-assets";
const url = "https://res.cloudinary.com/demo/image/upload/v1/bidlane/seller/photo/id.jpg";
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME", "demo"); mocks.findOwned.mockResolvedValue([]); });
afterEach(() => vi.unstubAllEnvs());
describe("uploaded asset ownership", () => {
  it("rejects an invented same-cloud URL and checks exact owner, purpose, and listing", async () => {
    await expect(checkOwnedAssets({ userId: "seller", kind: "PHOTO", urls: [url], listingId: "listing" })).resolves.toEqual({ ok: false, reason: "file-not-owned" });
    expect(mocks.findOwned).toHaveBeenCalledWith({ userId: "seller", kind: "PHOTO", urls: [url], listingId: "listing" });
  });
  it.each([url.replace("/demo/", "/other/"), url + "?a=1", url + "#fragment", url.replace("https:", "http:"), "https://example.com/file.jpg", url.replace("res.cloudinary.com", "res.cloudinary.com.evil.test")])("rejects foreign or noncanonical URLs: %s", async (foreign) => {
    await expect(checkOwnedAssets({ userId: "seller", kind: "PHOTO", urls: [foreign] })).resolves.toEqual({ ok: false, reason: "file-not-uploaded" });
    expect(mocks.findOwned).not.toHaveBeenCalled();
  });
  it("accepts ledger assets and deduplicates the lookup", async () => {
    mocks.findOwned.mockResolvedValue([{ url }]);
    await expect(checkOwnedAssets({ userId: "seller", kind: "PHOTO", urls: [url, url] })).resolves.toEqual({ ok: true });
    expect(mocks.findOwned.mock.calls[0][0]).toEqual({ userId: "seller", kind: "PHOTO", urls: [url], listingId: undefined });
  });
  it("preserves exact legacy files on the edited object without trusting other legacy URLs", async () => {
    const legacy = "https://res.cloudinary.com/old-cloud/image/upload/old.jpg";
    await expect(checkListingAssets("seller", { images: [legacy], vehicleRecords: [{ label: "Renamed", url: legacy }] }, { images: [legacy], vehicleRecords: [{ label: "", url: legacy }] })).resolves.toEqual({ ok: true });
    expect(mocks.findOwned).not.toHaveBeenCalled();
    await expect(checkListingAssets("seller", { images: [legacy] })).resolves.toEqual({ ok: false, reason: "file-not-uploaded" });
    await expect(checkListingAssets("seller", { images: [], vehicleRecords: [{ url: legacy }] }, { images: [legacy] })).resolves.toEqual({ ok: false, reason: "file-not-uploaded" });
  });
  it("checks records independently of photos", async () => {
    const record = url.replace(".jpg", ".pdf");
    mocks.findOwned.mockResolvedValueOnce([{ url }]);
    await expect(checkListingAssets("seller", { images: [url], vehicleRecords: [{ label: "Receipt", url: record }] })).resolves.toEqual({ ok: false, reason: "file-not-owned" });
    expect(mocks.findOwned.mock.calls[1][0]).toMatchObject({ userId: "seller", kind: "RECORD", urls: [record] });
  });
  it("fails closed without cloud configuration, allowing unchanged legacy avatars", async () => {
    vi.stubEnv("NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME", "");
    await expect(checkOwnedAssets({ userId: "seller", kind: "PROFILE", urls: [url] })).resolves.toEqual({ ok: false, reason: "uploads-unavailable" });
    await expect(checkOwnedAssets({ userId: "seller", kind: "PROFILE", urls: [url], existingUrls: [url] })).resolves.toEqual({ ok: true });
  });
});
