import { beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeRealtime } from "@/server/realtime/testing";
import { TransactionRetryLimitError } from "@/prisma/native/transaction-errors";

const mocks = vi.hoisted(() => ({ user: vi.fn(), act: vi.fn(), submit: vi.fn(), queue: vi.fn(), insert: vi.fn(), byId: vi.fn() }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/platform/native-repositories", () => ({
  getNativeRepositories: () => ({ problemReports: mocks }),
  withNativeTransaction: (operation: (tx: unknown) => unknown) =>
    operation({ problemReports: mocks, notifications: { insertOnce: mocks.insert }, users: { byId: mocks.byId } }),
}));

import { POST } from "@/app/api/listing/[id]/reports/route";
import { getReportQueue } from "@/server/listing/problem-reports";
import { PATCH } from "./route";

const listingId = "abcdef0123456789abcdef01";
const context = { params: Promise.resolve({ id: listingId }) };
const input = { category: "pickup", number: 1, description: "  Missed pickup  " };
const action = { id: `${listingId}:${listingId}:1`, revision: 1, action: "resolve", resolution: " Pickup rescheduled. " };
const declaration = {
  id: action.id, revision: 1, action: "resolve-and-declare-failure", resolution: "Case closed.",
  category: "paymentReversal", explanation: "Private evidence", confirmed: true,
};
const request = (body: unknown) => new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: "participant", role: "USER" });
});

describe("participant reports", () => {
  it.each([
    { role: "seller" }, { reporterId: "someone" }, { status: "resolved" }, { number: 0 },
    { description: "  " }, { description: "x".repeat(2001) }, { category: "anything" },
  ])("rejects spoofed or invalid fields %j", async fields => {
    expect((await POST(request({ ...input, ...fields }), context)).status).toBe(400);
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("submits as the signed-in user and keeps the response private", async () => {
    mocks.submit.mockResolvedValue({ status: "open" });
    const response = await POST(request(input), context);
    expect(mocks.submit).toHaveBeenCalledWith(listingId, "participant", { ...input, description: "Missed pickup" }, expect.any(Date));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ report: { status: "open" } });
  });

  it.each([["not-found", 404], ["invalid-category", 400], ["conflict", 409]])("maps %s", async (reason, status) => {
    mocks.submit.mockResolvedValue(reason);
    expect((await POST(request(input), context)).status).toBe(status);
  });
});

describe("admin report access", () => {
  it("denies the queue before reading any reports", async () => {
    expect(await getReportQueue(1, false)).toEqual({ ok: false, reason: "not-admin" });
    mocks.user.mockResolvedValue(null);
    expect(await getReportQueue(1, false)).toEqual({ ok: false, reason: "signed-out" });
    expect(mocks.queue).not.toHaveBeenCalled();
  });

  it.each([{ resolution: " " }, { note: "private" }, { revision: -1 }, { adminId: "other" }, { action: "reopen" }])(
    "rejects invalid actions and mixed internal and reporter fields %j", async fields => {
      mocks.user.mockResolvedValue({ id: "admin", role: "ADMIN" });
      expect((await PATCH(request({ ...action, ...fields }))).status).toBe(400);
      expect(mocks.act).not.toHaveBeenCalled();
    },
  );

  it("notifies only the stored reporter and refuses stale resolutions", async () => {
    mocks.user.mockResolvedValue({ id: "admin", role: "ADMIN" });
    mocks.act.mockResolvedValueOnce({ reporterId: "buyer", listingId, number: 1, vehicle: "2021 Porsche Cayman" })
      .mockResolvedValueOnce(null);
    const realtime = installFakeRealtime();
    try {
      const response = await PATCH(request(action));
      expect(await response.json()).toEqual({ ok: true });
      expect(mocks.act).toHaveBeenCalledWith("admin", { ...action, resolution: "Pickup rescheduled." }, expect.any(Date));
      expect((await PATCH(request(action))).status).toBe(409);
      expect(mocks.insert).toHaveBeenCalledExactlyOnceWith({
        userId: "buyer", kind: "report", eventKey: `report-resolved:${listingId}:1`,
        title: "Your problem report was resolved",
        message: "Read BidLane’s response about the 2021 Porsche Cayman in Purchases & Sales.",
        href: `/account/shipments#report-${listingId}-1`, actionLabel: "View Resolution",
        tone: "neutral", createdAt: mocks.act.mock.calls[0][2],
      });
      expect(realtime.published).toEqual([{ channel: "user:buyer", event: "notifications-changed", payload: {} }]);
    } finally {
      realtime.uninstall();
    }
  });

  it.each([{ action: "review" }, { action: "note", note: "Internal only" }])("keeps $action silent", async update => {
    mocks.user.mockResolvedValue({ id: "admin", role: "ADMIN" });
    mocks.act.mockResolvedValue({ reporterId: "buyer", listingId, number: 1, vehicle: "2021 Porsche Cayman" });
    expect((await PATCH(request({ id: action.id, revision: 0, ...update }))).status).toBe(200);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("asks the administrator to retry after transaction contention", async () => {
    mocks.user.mockResolvedValue({ id: "admin", role: "ADMIN" });
    mocks.act.mockRejectedValueOnce(new TransactionRetryLimitError());
    expect((await PATCH(request(action))).status).toBe(503);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("accepts a confirmed Failure declaration and notifies both participants after commit", async () => {
    mocks.user.mockResolvedValue({ id: "admin", role: "ADMIN" });
    mocks.byId.mockResolvedValue({ id: "admin", role: "ADMIN" });
    mocks.act.mockResolvedValue({
      reporterId: "buyer", counterpartyId: "seller", listingId, number: 1, vehicle: "2021 Porsche Cayman",
    });
    const realtime = installFakeRealtime();
    try {
      const response = await PATCH(request({
        ...declaration, resolution: " Case closed. ", explanation: " Private evidence ",
      }));
      expect(await response.json()).toEqual({ ok: true });
      expect(mocks.act).toHaveBeenCalledWith("admin", declaration, expect.any(Date));
      expect(mocks.insert.mock.calls.map(([notice]) => [notice.userId, notice.title])).toEqual([
        ["buyer", "Your problem report was resolved"], ["buyer", "Failed handoff"], ["seller", "Failed handoff"],
      ]);
      expect(JSON.stringify(mocks.insert.mock.calls)).not.toMatch(/Private evidence|Case closed|paymentReversal/);
      expect(realtime.published.map(({ channel }) => channel)).toEqual(["user:buyer", "user:seller"]);
    } finally {
      realtime.uninstall();
    }
  });

  it.each([{ confirmed: false }, { confirmed: undefined }, { explanation: " " }, { category: "pickup" }, { resolution: undefined }])(
    "rejects an unconfirmed or incomplete Failure declaration %j", async fields => {
      mocks.user.mockResolvedValue({ id: "admin", role: "ADMIN" });
      expect((await PATCH(request({ ...declaration, ...fields }))).status).toBe(400);
      expect(mocks.act).not.toHaveBeenCalled();
    },
  );
});
