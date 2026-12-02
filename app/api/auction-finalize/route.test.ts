import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ finalizeAuction: vi.fn() }));

vi.mock("@/server/auction/auction-finalization", () => ({
  finalizeAuction: mocks.finalizeAuction,
}));

import { POST } from "./route";

const listingId = "abcdef0123456789abcdef01";
const auctionEndsAt = new Date("2026-09-10T12:00:00.000Z");

function request(body: unknown = { listingId }) {
  return new Request("http://localhost/api/auction-finalize", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

describe("POST /api/auction-finalize", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.finalizeAuction.mockResolvedValue({ ok: true, endedNow: true, result: "SOLD", auctionEndsAt });
  });

  it("validates the listing ID", async () => {
    const response = await POST(request({ listingId: "invalid" }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Invalid listing ID" });
    expect(mocks.finalizeAuction).not.toHaveBeenCalled();
  });

  it("ends an Auction whose deadline has passed", async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.finalizeAuction).toHaveBeenCalledWith(listingId);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      endedNow: true,
      result: "SOLD",
      auctionEndsAt: auctionEndsAt.toISOString(),
    });
  });

  it("is idempotent when the Auction already ended", async () => {
    mocks.finalizeAuction.mockResolvedValue({ ok: true, endedNow: false, result: "SOLD" });

    const response = await POST(request());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true, endedNow: false, result: "SOLD" });
  });

  it("refuses a request before the deadline", async () => {
    mocks.finalizeAuction.mockResolvedValue({ ok: false, reason: "not-due", auctionEndsAt: new Date("2026-09-10T12:01:00.000Z") });

    const response = await POST(request());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual({
      error: "Auction cannot end before its scheduled time",
    });
  });

  it("refuses a missing Listing", async () => {
    mocks.finalizeAuction.mockResolvedValue({ ok: false, reason: "not-found" });

    const response = await POST(request());

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "Listing not found" });
  });
});
