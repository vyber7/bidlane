import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/app/hooks/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/hooks/api-client")>();
  const as = (method: string) => (url: string, data: unknown, config?: { headers?: unknown }) =>
    mocks.request({ method, url, data, ...config });
  return { ...actual, api: { ...actual.api, post: as("post"), patch: as("patch") } };
});
import { ApiRequestError } from "./api-client";
import { ClientWrite, type WriteRequest } from "./client-write";

const bid = (bidAmount = 12000): WriteRequest => ({
  method: "post", url: "/api/place-bid", body: { listingId: "listing-1", bidAmount }, key: { header: "Idempotency-Key" },
});
const failure = (status?: number, error?: string) => status === undefined
  ? new ApiRequestError("The request did not complete.")
  : new ApiRequestError("Request failed", { status, data: error ? { error } : {} });

/** What went over the wire on each attempt. */
const sent = () => mocks.request.mock.calls.map(([config]) => config);

function newWrite() {
  return new ClientWrite<{ id: string }>({ failureMessage: "Could not save." });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockResolvedValue({ data: { id: "result" } });
});

describe("sending a write", () => {
  it("attaches a fresh key as a header and settles with the response", async () => {
    const write = newWrite();
    await expect(write.send(bid())).resolves.toEqual({ status: "settled", result: { id: "result" } });
    expect(write.state).toEqual({ status: "settled", result: { id: "result" } });
    expect(sent()).toEqual([{
      method: "post", url: "/api/place-bid", data: { listingId: "listing-1", bidAmount: 12000 },
      headers: { "Idempotency-Key": expect.stringMatching(/^[a-f0-9-]{36}$/) },
    }]);
  });
});

describe("a write identified by its body", () => {
  it("replays a keyless request, such as a Submission of one Draft revision, unchanged", async () => {
    mocks.request.mockRejectedValueOnce(failure(504));
    const write = newWrite();
    await write.send({ method: "post", url: "/api/new-listing", body: { draftId: "draft-1", revision: 3 }, key: null });
    await write.retry();
    expect(sent()).toEqual([
      { method: "post", url: "/api/new-listing", data: { draftId: "draft-1", revision: 3 } },
      { method: "post", url: "/api/new-listing", data: { draftId: "draft-1", revision: 3 } },
    ]);
  });
});

describe("a failed write", () => {
  it.each([
    { status: undefined, outcome: "uncertain" },
    { status: 408, outcome: "uncertain" },
    { status: 500, outcome: "uncertain" },
    { status: 503, outcome: "uncertain" },
    { status: 400, outcome: "rejected", conflict: false },
    { status: 401, outcome: "rejected", conflict: false },
    { status: 409, outcome: "rejected", conflict: true },
    { status: 422, outcome: "rejected", conflict: false },
  ] as const)("is $outcome after a $status", async ({ status, outcome, ...rejected }) => {
    mocks.request.mockRejectedValueOnce(failure(status, "Server said no."));
    const write = newWrite();
    const message = status === undefined ? "Could not save." : "Server said no.";
    const expected = { status: outcome, code: status, ...rejected, message };
    await expect(write.send(bid())).resolves.toEqual(expected);
    expect(write.state).toEqual(expected);
  });
});

describe("a refusal the client acts on", () => {
  it("keeps the refusal code a route names", async () => {
    mocks.request.mockRejectedValueOnce(new ApiRequestError("Request failed", { status: 403, data: { error: "Register first.", code: "registration-required" } }));
    const expected = { status: "rejected", code: 403, conflict: false, message: "Register first.", reason: "registration-required" };
    await expect(newWrite().send(bid())).resolves.toStrictEqual(expected);
  });

  it("names no reason when the route sends no code", async () => {
    mocks.request.mockRejectedValueOnce(failure(403, "Selling is restricted."));
    await expect(newWrite().send(bid())).resolves.toStrictEqual({ status: "rejected", code: 403, conflict: false, message: "Selling is restricted." });
  });
});

describe("retrying an uncertain write", () => {
  it("keeps a rate-limited write uncertain and resends it with the same key", async () => {
    mocks.request.mockRejectedValueOnce(failure(429, "Too many requests"));
    const write = newWrite();
    await expect(write.send(bid())).resolves.toMatchObject({ status: "uncertain", code: 429 });
    await expect(write.retry()).resolves.toEqual({ status: "settled", result: { id: "result" } });
    const [first, retry] = sent();
    expect(retry).toEqual(first);
  });

  it("replays the original request after the form changed", async () => {
    mocks.request.mockRejectedValueOnce(failure());
    const write = newWrite();
    const correction: WriteRequest = {
      method: "patch", url: "/api/listings/listing-1", key: { field: "correctionKey" },
      body: { details: { title: "Original" }, photos: ["a.jpg"] },
    };
    await write.send(correction);
    (correction.body.details as { title: string }).title = "Edited since";
    (correction.body.photos as string[]).push("b.jpg");
    await write.retry();
    const [first, retry] = sent();
    expect(first.data).toEqual({ details: { title: "Original" }, photos: ["a.jpg"], correctionKey: expect.stringMatching(/^[a-f0-9-]{36}$/) });
    expect(retry).toEqual(first);
  });

  it("keeps the write after a 401 during replay, so signing back in can settle it", async () => {
    mocks.request.mockRejectedValueOnce(failure()).mockRejectedValueOnce(failure(401, "Please sign in"));
    const write = newWrite();
    await write.send(bid());
    await expect(write.retry()).resolves.toEqual({ status: "uncertain", code: 401, message: "Please sign in" });
    await expect(write.retry()).resolves.toMatchObject({ status: "settled" });
    const [first, ...retries] = sent();
    expect(retries).toEqual([first, first]);
  });

  it("drops the write once a replay is definitely rejected", async () => {
    mocks.request.mockRejectedValueOnce(failure(503)).mockRejectedValueOnce(failure(409, "Auction closed"));
    const write = newWrite();
    await write.send(bid());
    await expect(write.retry()).resolves.toEqual({ status: "rejected", code: 409, conflict: true, message: "Auction closed" });
    await write.retry();
    expect(sent()).toHaveLength(2);
  });
});


describe("one write at a time", () => {
  it("refuses a newer write until the uncertain one is settled", async () => {
    mocks.request.mockRejectedValueOnce(failure());
    const write = newWrite();
    await write.send(bid(12000));
    await expect(write.send(bid(13000))).rejects.toThrow(/settle/i);
    expect(sent()).toHaveLength(1);
    await expect(write.retry()).resolves.toMatchObject({ status: "settled" });
    await write.send(bid(13000));
    const [first, replay, newer] = sent();
    expect(replay).toEqual(first);
    expect(newer.data).toEqual({ listingId: "listing-1", bidAmount: 13000 });
    expect(newer.headers["Idempotency-Key"]).not.toBe(first.headers["Idempotency-Key"]);
  });

  it("settles a write still in flight by waiting for it", async () => {
    let respond!: (response: unknown) => void;
    mocks.request.mockReturnValueOnce(new Promise((resolve) => { respond = resolve; }));
    const write = newWrite();
    const sending = write.send(bid());
    expect(write.state).toEqual({ status: "sending", replaying: false });
    await expect(write.send(bid())).rejects.toThrow(/settle/i);
    const settling = write.retry();
    respond({ data: { id: "first" } });
    await expect(settling).resolves.toEqual({ status: "settled", result: { id: "first" } });
    await sending;
    expect(sent()).toHaveLength(1);
  });

  it("settles nothing when no write is pending", async () => {
    const write = newWrite();
    await expect(write.retry()).resolves.toEqual({ status: "idle" });
    expect(sent()).toHaveLength(0);
  });

  it("returns to idle when a rejected write is discarded, and the next write gets a fresh key", async () => {
    mocks.request.mockRejectedValueOnce(failure(422, "Bid too low"));
    const write = newWrite();
    await write.send(bid(9000));
    write.discard();
    expect(write.state).toEqual({ status: "idle" });
    await write.send(bid(12000));
    const [rejected, fresh] = sent();
    expect(fresh.headers["Idempotency-Key"]).not.toBe(rejected.headers["Idempotency-Key"]);
  });

  it("forgets an uncertain write the user abandons", async () => {
    mocks.request.mockRejectedValueOnce(failure());
    const write = newWrite();
    await write.send(bid());
    write.discard();
    await expect(write.retry()).resolves.toEqual({ status: "idle" });
    expect(sent()).toHaveLength(1);
  });
});
