import { beforeEach, describe, expect, it, vi } from "vitest";
import { installFakeRealtime } from "@/server/realtime/testing";
import { TransactionRetryLimitError } from "@/prisma/native/transaction-errors";

const mocks = vi.hoisted(() => ({ user: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn(), create: vi.fn(), insertOnce: vi.fn(), transaction: vi.fn() }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.user }));
vi.mock("@/server/platform/read-repositories", () => ({ getReadRepositories: () => { throw new Error("Unexpected overview query"); } }));
vi.mock("@/server/platform/logger", () => ({ logger: { error: vi.fn() } }));
vi.mock("@/server/platform/native-repositories", () => ({ withNativeTransaction: mocks.transaction }));
import { POST } from "./route";

const id = "abcdef0123456789abcdef01";
const submit = (body: unknown = { revision: 3, decision: "APPROVED" }) => POST(new Request("http://localhost/api/admin/listings/review", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  const realtime = installFakeRealtime();
  mocks.user.mockResolvedValue({ id: "admin", role: "ADMIN", name: "Reviewer" });
  mocks.findUnique.mockResolvedValue({ id, userId: "seller", status: "UPCOMING", reviewRevision: 3, reviewStatus: "PENDING" });
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.create.mockResolvedValue({ id: "review" });
  mocks.transaction.mockImplementation(async (callback) => callback({
    listingAuthoring: { find: mocks.findUnique, setReview: mocks.updateMany, addReview: mocks.create },
    savedSearches: { candidates: () => [] },
    notifications: { insertOnce: mocks.insertOnce },
  }));
  return realtime.uninstall;
});

describe("Review decisions", () => {
  it.each([[null, 401], [{ id: "buyer", role: "USER" }, 403]])("rejects unauthorized callers before any data access", async (user, status) => {
    mocks.user.mockResolvedValue(user);
    expect((await submit()).status).toBe(status);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("approves the reviewed version and records who reviewed it in the same transaction", async () => {
    expect((await submit()).status).toBe(200);
    expect(mocks.updateMany).toHaveBeenCalledWith(id, { revision: 3, decision: "APPROVED", reason: "" }, expect.any(Date), false);
    expect(mocks.create).toHaveBeenCalledWith(id, { revision: 3, decision: "APPROVED", reason: "" }, { id: "admin", name: "Reviewer" }, expect.any(Date));
    expect(mocks.insertOnce).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "review", userId: "seller" }));
  });
  it("saves actionable feedback and revokes approval when changes are requested", async () => {
    mocks.findUnique.mockResolvedValue({ id, userId: "seller", status: "UPCOMING", reviewRevision: 3, reviewStatus: "APPROVED" });
    expect((await submit({ revision: 3, decision: "CHANGES_REQUESTED", reason: "  Show the title status and underbody photos.  " })).status).toBe(200);
    expect(mocks.updateMany.mock.calls[0][1]).toEqual({ decision: "CHANGES_REQUESTED", reason: "Show the title status and underbody photos.", revision: 3 });
  });
  it.each([
    { revision: 3, decision: "CHANGES_REQUESTED", reason: " " },
    { revision: 3, decision: "APPROVED", reason: "a".repeat(2001) },
    { revision: -1, decision: "APPROVED" }, { decision: "APPROVED" },
    { revision: 3, decision: "LIVE" },
  ])("validates a review before writes", async (body) => {
    expect((await submit(body)).status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it.each(["LIVE", "ENDED"])("does not change %s auction outcomes", async (status) => {
    mocks.findUnique.mockResolvedValue({ id, userId: "seller", status, reviewRevision: 3 });
    const response = await submit();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Only upcoming listings can be reviewed." });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("answers a missing Listing as not found", async () => {
    mocks.findUnique.mockResolvedValue(null);
    const response = await submit();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Listing not found." });
  });
  it("rejects a review of a stale version", async () => {
    expect((await submit({ revision: 2, decision: "APPROVED" })).status).toBe(409);
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });
  it("rejects a racing seller edit, admin decision, or auction start without recording a decision", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });
    const response = await submit();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "This listing changed. Reload and review the latest version." });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  // Listings stored without a revision read as revision 0 (see the Listing codec).
  it("reviews an Upcoming Listing that has never had a Correction, at revision 0", async () => {
    mocks.findUnique.mockResolvedValue({ id, userId: "seller", status: "UPCOMING", reviewRevision: 0 });
    expect((await submit({ revision: 0, decision: "APPROVED" })).status).toBe(200);
    expect(mocks.updateMany.mock.calls[0][1].revision).toBe(0);
  });
  it("fails the transaction if the audit cannot be saved", async () => {
    mocks.create.mockRejectedValueOnce(new Error("private error"));
    const response = await submit();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Could not save this review. Please try again." });
  });
  it("returns a retryable conflict on a MongoDB transaction write conflict", async () => {
    mocks.transaction.mockRejectedValueOnce(new TransactionRetryLimitError());
    const response = await submit();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "This listing changed. Reload and review the latest version." });
  });
});
