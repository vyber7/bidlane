import { describe, expect, it } from "vitest";
import { classifyFailedBidRequest } from "./auction";

describe("classifying a failed bid request", () => {
  it.each([
    { status: undefined, outcome: "uncertain", why: "no response" },
    { status: 400, outcome: "rejected", why: "validation" },
    { status: 401, outcome: "rejected", why: "sign-in required" },
    { status: 403, outcome: "rejected", why: "email not verified" },
    { status: 404, outcome: "rejected", why: "Listing not found" },
    { status: 408, outcome: "uncertain", why: "request timeout" },
    { status: 409, outcome: "rejected", why: "Auction not open" },
    { status: 413, outcome: "rejected", why: "body too large" },
    { status: 422, outcome: "rejected", why: "bid below minimum" },
    { status: 429, outcome: "uncertain", why: "rate limited" },
    { status: 499, outcome: "rejected", why: "last client error" },
    { status: 500, outcome: "uncertain", why: "server error" },
    { status: 502, outcome: "uncertain", why: "bad gateway" },
    { status: 503, outcome: "uncertain", why: "busy" },
    { status: 504, outcome: "uncertain", why: "gateway timeout" },
  ] as const)("treats $status ($why) as $outcome", ({ status, outcome }) => {
    expect(classifyFailedBidRequest(status)).toBe(outcome);
  });
});
