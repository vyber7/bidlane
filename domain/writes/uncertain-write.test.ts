import { describe, expect, it } from "vitest";
import { classifyFailedWrite } from "./uncertain-write";

describe("classifying a failed write", () => {
  it.each([
    { status: undefined, outcome: "uncertain", why: "no response" },
    { status: 400, outcome: "rejected", why: "validation" },
    { status: 401, outcome: "rejected", why: "sign-in required" },
    { status: 403, outcome: "rejected", why: "forbidden" },
    { status: 404, outcome: "rejected", why: "not found" },
    { status: 408, outcome: "uncertain", why: "request timeout" },
    { status: 409, outcome: "rejected", why: "conflict" },
    { status: 413, outcome: "rejected", why: "body too large" },
    { status: 422, outcome: "rejected", why: "unprocessable" },
    { status: 429, outcome: "uncertain", why: "rate limited" },
    { status: 499, outcome: "rejected", why: "last client error" },
    { status: 500, outcome: "uncertain", why: "server error" },
    { status: 502, outcome: "uncertain", why: "bad gateway" },
    { status: 503, outcome: "uncertain", why: "busy" },
    { status: 504, outcome: "uncertain", why: "gateway timeout" },
  ] as const)("treats a first attempt's $status ($why) as $outcome", ({ status, outcome }) => {
    expect(classifyFailedWrite(status, { replaying: false })).toBe(outcome);
  });

  it.each([
    { status: undefined, outcome: "uncertain", why: "no response" },
    { status: 400, outcome: "rejected", why: "validation" },
    { status: 401, outcome: "uncertain", why: "sign-in refused before the write is read" },
    { status: 409, outcome: "rejected", why: "conflict" },
    { status: 429, outcome: "uncertain", why: "rate limited" },
    { status: 500, outcome: "uncertain", why: "server error" },
  ] as const)("treats a replay's $status ($why) as $outcome", ({ status, outcome }) => {
    expect(classifyFailedWrite(status, { replaying: true })).toBe(outcome);
  });
});
