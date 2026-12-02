import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ read: vi.fn(), consume: vi.fn(), deleteExpired: vi.fn() }));
vi.mock("@/server/platform/native-repositories", () => ({ getNativeRepositories: () => ({ quotas: { abuse: mocks } }) }));
import { abusePolicies, checkAbuseLimit, type AbuseAction } from "./abuse-limits";
const now = Date.UTC(2026, 10, 5);
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("NEXTAUTH_SECRET", "quota-test-secret"); mocks.read.mockResolvedValue(null); mocks.deleteExpired.mockResolvedValue({ count: 0 }); mocks.consume.mockImplementation(async (id: string, expiresAt: Date) => ({ id, expiresAt, count: 1 })); });
afterEach(() => vi.unstubAllEnvs());
describe("shared abuse limits", () => {
  it.each(Object.keys(abusePolicies) as AbuseAction[])("isolates blocked %s subjects from shared budgets", async (action) => {
    const counts = new Map<string, number>();
    mocks.consume.mockImplementation(async (id: string, expiresAt: Date) => {
      const count = (counts.get(id) ?? 0) + 1;
      counts.set(id, count);
      return { id, expiresAt, count };
    });
    const limit = abusePolicies[action].subject[0][0];
    const results = await Promise.all(Array.from({ length: abusePolicies[action].global[0][0] + 10 }, (_, index) =>
      checkAbuseLimit(action, index % 2 ? " Driver@EXAMPLE.com " : "driver@example.com", now),
    ));
    expect(results.filter((result) => result.ok)).toHaveLength(limit);
    for (const [key, count] of counts) if (key.includes(":global:")) expect(count).toBe(limit);
    await expect(checkAbuseLimit(action, "another@example.com", now)).resolves.toEqual({ ok: true });
  });
  it("does not charge global budgets for an exhausted longer subject window", async () => {
    mocks.consume.mockImplementation(async (id: string, expiresAt: Date) => ({ id, expiresAt, count: id.startsWith("comment:subject:") && id.includes(":3600000:") ? 31 : 1 }));
    await expect(checkAbuseLimit("comment", "user", now)).resolves.toEqual({ ok: false, reason: "rate-limited", retryAfter: 3600 });
    expect(mocks.consume.mock.calls.some(([input]) => input.includes(":global:"))).toBe(false);
  });
  it.each(Object.keys(abusePolicies) as Array<keyof typeof abusePolicies>)("blocks the exhausted %s subject budget", async (action) => {
    const limit = abusePolicies[action].subject[0][0];
    mocks.consume.mockImplementation(async (id: string, expiresAt: Date) => ({ id, expiresAt, count: id.includes(":subject:") ? limit + 1 : 1 }));
    await expect(checkAbuseLimit(action, "user@example.com", now)).resolves.toEqual({ ok: false, reason: "rate-limited", retryAfter: abusePolicies[action].subject[0][1] / 1000 });
  });
  it("uses one privacy-preserving identity for case/space variants", async () => {
    await checkAbuseLimit("login", " Driver@example.com ", now);
    await checkAbuseLimit("login", "driver@EXAMPLE.com", now);
    const subjects = mocks.consume.mock.calls.map(([input]) => input).filter((id) => id.includes(":subject:"));
    expect(subjects).toHaveLength(2);
    expect(subjects[0]).toBe(subjects[1]);
    expect(JSON.stringify(mocks.consume.mock.calls)).not.toContain("example.com");
    expect(subjects[0]).toMatch(/subject:[a-f0-9]{64}:/);
  });
  it.each(Object.keys(abusePolicies) as AbuseAction[])("preserves the global %s admission cap under concurrent distinct subjects", async (action) => {
    const counts = new Map<string, number>();
    mocks.consume.mockImplementation(async (id: string, expiresAt: Date) => {
      const count = (counts.get(id) ?? 0) + 1;
      counts.set(id, count);
      return { id, expiresAt, count };
    });
    const limit = abusePolicies[action].global[0][0];
    const results = await Promise.all(Array.from({ length: limit + 5 }, (_, index) => checkAbuseLimit(action, `user-${index}`, now)));
    expect(results.filter((result) => result.ok)).toHaveLength(limit);
    for (const result of results) if (!result.ok) expect(result).toEqual({ ok: false, reason: "rate-limited", retryAfter: 60 });
  });
  it("rejects known global exhaustion without allocating subject buckets", async () => {
    mocks.read.mockResolvedValue({ count: 100 });
    await expect(checkAbuseLimit("login", "rotating@example.com", now)).resolves.toEqual({ ok: false, reason: "rate-limited", retryAfter: 60 });
    expect(mocks.consume).not.toHaveBeenCalled();
  });
  it.each([["login", 60000, 101, 60], ["login", 3600000, 1001, 3600], ["registration", 60000, 11, 60], ["registration", 3600000, 101, 3600], ["bid", 60000, 601, 60], ["comment", 60000, 121, 60]] as const)("enforces the %s %i global cap even when its precheck was stale", async (action, window, count, retryAfter) => {
    mocks.consume.mockImplementation(async (id: string, expiresAt: Date) => ({ id, expiresAt, count: id.startsWith(`${action}:global:${window}:`) ? count : 1 }));
    await expect(checkAbuseLimit(action, "fresh-user", now)).resolves.toEqual({ ok: false, reason: "rate-limited", retryAfter });
  });
  it("fails closed when a global precheck cannot be read", async () => {
    mocks.read.mockRejectedValueOnce(new Error("down"));
    await expect(checkAbuseLimit("login", "user", now)).resolves.toEqual({ ok: false, reason: "unavailable" });
    expect(mocks.consume).not.toHaveBeenCalled();
  });
  it("enforces atomic budgets under concurrent requests", async () => {
    const counts = new Map<string, number>();
    mocks.consume.mockImplementation(async (id: string, expiresAt: Date) => {
      const count = (counts.get(id) ?? 0) + 1; counts.set(id, count); return { id, expiresAt, count };
    });
    const results = await Promise.all(Array.from({ length: 11 }, () => checkAbuseLimit("login", "driver@example.com", now)));
    expect(results.filter((result) => result.ok)).toHaveLength(10);
    expect(results.filter((result) => !result.ok)).toHaveLength(1);
    await expect(checkAbuseLimit("login", "another@example.com", now)).resolves.toEqual({ ok: true });
  });
  it("fails closed on storage/configuration errors", async () => {
    mocks.consume.mockRejectedValueOnce(new Error("private DB error"));
    await expect(checkAbuseLimit("bid", "user", now)).resolves.toEqual({ ok: false, reason: "unavailable" });
    vi.stubEnv("NEXTAUTH_SECRET", "");
    await expect(checkAbuseLimit("bid", "user", now)).resolves.toEqual({ ok: false, reason: "unavailable" });
  });
  it("permits a new bucket after the previous time window expires", async () => {
    await checkAbuseLimit("comment", "user", now);
    await checkAbuseLimit("comment", "user", now + 60000);
    const globals = mocks.consume.mock.calls.map(([input]) => input).filter((id) => id.startsWith("comment:global:"));
    expect(globals).toHaveLength(2);
    expect(globals[0]).not.toBe(globals[1]);
    expect(mocks.deleteExpired).toHaveBeenLastCalledWith(new Date(now + 60000));
  });
});
