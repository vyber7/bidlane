import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BidOutcome } from "@/server/auction/auction-commands";

const mocks = vi.hoisted(() => ({ getCurrentUser: vi.fn(), placeBid: vi.fn() }));

vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.getCurrentUser }));
vi.mock("@/server/auction/auction-commands", () => ({ placeBid: mocks.placeBid }));

import { POST } from "./route";

const listingId = "abcdef0123456789abcdef01";
const key = "test-bid-request-0001";
const bidder = { id: "bidder", email: "bidder@test.dev", emailVerified: new Date("2026-09-01T00:00:00.000Z") };

function request(body: unknown, idempotencyKey: string | null = key) {
  return new Request("http://localhost/api/place-bid", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...(idempotencyKey === null ? {} : { "Idempotency-Key": idempotencyKey }) },
  });
}

const response = {
  bid: { id: "bid-1", amount: 1000, listingId, userId: "bidder", user: { name: "Buyer" }, createdAt: "2026-09-04T12:00:00.000Z" },
  currentBid: 1000,
  auctionEndsAt: "2026-09-04T13:00:00.000Z",
};

describe("POST /api/place-bid", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUser.mockResolvedValue(bidder);
    mocks.placeBid.mockResolvedValue({ ok: true, replayed: false, response } satisfies BidOutcome);
  });

  it.each([null, "", "short", "x".repeat(129), "invalid key with spaces"])("rejects invalid idempotency key %j before placing a bid", async (key) => {
    expect((await POST(request({ listingId, bidAmount: 1000 }, key))).status).toBe(400);
    expect(mocks.placeBid).not.toHaveBeenCalled();
  });

  it("places the parsed bid for the signed-in bidder under their key", async () => {
    const accepted = await POST(request({ listingId, bidAmount: "1000" }));
    expect(accepted.status).toBe(201);
    await expect(accepted.json()).resolves.toEqual(response);
    expect(mocks.placeBid).toHaveBeenCalledWith({ bidder, listingId, amount: 1000, key });
  });

  it("returns a replayed bid exactly as first accepted", async () => {
    mocks.placeBid.mockResolvedValue({ ok: true, replayed: true, response } satisfies BidOutcome);
    const replay = await POST(request({ listingId, bidAmount: 1000 }));
    expect(replay.status).toBe(201);
    await expect(replay.json()).resolves.toEqual(response);
  });

  it.each([
    [{ reason: "key-reused" }, 409, "Idempotency-Key was already used for a different bid"],
    [{ reason: "unverified" }, 403, "Verify your email in Account → Profile to continue."],
    [{ reason: "registration-required" }, 403, "Complete bidder registration in Account → Profile before bidding."],
    [{ reason: "restricted" }, 403, "Bidding is restricted. See your profile for details."],
    [{ reason: "not-found" }, 404, "Listing not found"],
    [{ reason: "own-listing" }, 403, "Sellers cannot bid on their listing"],
    [{ reason: "not-open" }, 409, "Auction is not open for bidding"],
    [{ reason: "unconfigured" }, 409, "Auction bidding is not configured"],
    [{ reason: "limit-reached" }, 409, "Auction cannot accept a higher bid"],
    [{ reason: "below-minimum", minimumBid: 1600 }, 400, "Bid must be at least 1600"],
    [{ reason: "outpaced" }, 409, "The auction changed while placing this bid; please try again"],
    [{ reason: "busy" }, 503, "Bidding is busy; retry this same request"],
  ] as const)("maps the %j rejection to %i", async (rejection, status, error) => {
    mocks.placeBid.mockResolvedValue({ ok: false, ...rejection });
    const rejected = await POST(request({ listingId, bidAmount: 1000 }));
    expect(rejected.status).toBe(status);
    await expect(rejected.json()).resolves.toEqual({ error });
  });

  it("answers a bid quota refusal with the quota's status, message and Retry-After", async () => {
    mocks.placeBid.mockResolvedValue({ ok: false, reason: "rate-limited", retryAfter: 42 } satisfies BidOutcome);
    const limited = await POST(request({ listingId, bidAmount: 1000 }));
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("42");
    await expect(limited.json()).resolves.toEqual({ error: "Too many requests. Please wait before trying again." });

    mocks.placeBid.mockResolvedValue({ ok: false, reason: "unavailable" } satisfies BidOutcome);
    const unavailable = await POST(request({ listingId, bidAmount: 1000 }));
    expect(unavailable.status).toBe(503);
    await expect(unavailable.json()).resolves.toEqual({ error: "This action is temporarily unavailable. Please try again later." });
  });
});
