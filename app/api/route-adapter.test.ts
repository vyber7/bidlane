import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ currentUser: vi.fn(), logError: vi.fn(), logWarn: vi.fn() }));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.currentUser }));
vi.mock("@/server/platform/logger", () => ({ logger: { error: mocks.logError, warn: mocks.logWarn } }));

import { route } from "./route-adapter";
import { z } from "@/domain/schemas/zod";

const user = { id: "user", email: "user@test.dev", emailVerified: new Date("2026-01-01"), role: "USER" };
const post = (body?: string, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/test", { method: "POST", body, headers });

const command = vi.fn();
const failure = { event: "test.failed", message: "Something went wrong. Please try again." };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.currentUser.mockResolvedValue(user);
  command.mockResolvedValue({ ok: true, done: true });
});
afterEach(() => vi.unstubAllEnvs());

describe("sign-in policies", () => {
  const handlerFor = (signIn: Parameters<typeof route>[0]["signIn"]) => route({ signIn, run: command, refusals: {}, respond: () => Response.json({ done: true }), failure });

  it.each(["user", "verified", "admin"] as const)("refuses a signed-out request under the %s policy with the shared sign-in response", async (signIn) => {
    mocks.currentUser.mockResolvedValue(null);
    const response = await handlerFor(signIn)(post());
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Please sign in to continue." });
    expect(command).not.toHaveBeenCalled();
  });

  it("refuses an unverified user under the verified policy with the shared verify response", async () => {
    mocks.currentUser.mockResolvedValue({ ...user, emailVerified: null });
    const response = await handlerFor("verified")(post());
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "Verify your email in Account → Profile to continue." });
    expect(command).not.toHaveBeenCalled();
  });

  it("refuses a non-administrator under the admin policy with the shared administrators-only response", async () => {
    const response = await handlerFor("admin")(post());
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "Admin access required." });
    expect(command).not.toHaveBeenCalled();
  });

  it.each([
    ["user", user],
    ["verified", user],
    ["admin", { ...user, role: "ADMIN" }],
  ] as const)("passes the signed-in user to the command under the %s policy", async (signIn, signedIn) => {
    mocks.currentUser.mockResolvedValue(signedIn);
    expect((await handlerFor(signIn)(post())).status).toBe(200);
    expect(command).toHaveBeenCalledWith(expect.objectContaining({ user: signedIn }));
  });

  it("runs a command with no sign-in policy without looking up the user", async () => {
    expect((await handlerFor("none")(post())).status).toBe(200);
    expect(mocks.currentUser).not.toHaveBeenCalled();
  });

  describe("scheduled-job secret", () => {
    it("accepts the configured secret as a bearer token without looking up a user", async () => {
      vi.stubEnv("CRON_SECRET", "job-secret");
      expect((await handlerFor("scheduled-job")(post(undefined, { authorization: "Bearer job-secret" }))).status).toBe(200);
      expect(mocks.currentUser).not.toHaveBeenCalled();
    });

    it.each([
      ["a missing header", "job-secret", undefined],
      ["a wrong secret", "job-secret", "Bearer other"],
      ["an unconfigured secret", "", "Bearer "],
    ])("refuses %s", async (_, secret, authorization) => {
      vi.stubEnv("CRON_SECRET", secret);
      const response = await handlerFor("scheduled-job")(post(undefined, authorization ? { authorization } : {}));
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
      expect(command).not.toHaveBeenCalled();
    });
  });
});

describe("request parsing", () => {
  const schema = z.object({ amount: z.number({ error: "Amount must be a number" }) });
  const handler = route({
    signIn: "none",
    params: z.object({ id: z.string().regex(/^\d+$/, "Invalid id") }),
    body: { schema, maxBytes: 64 },
    headers: z.object({ "idempotency-key": z.string({ error: "Key required" }) }),
    run: command,
    refusals: {},
    respond: () => Response.json({ done: true }),
    failure,
  });
  const call = (body: string, { id = "1", key = "k" as string | null } = {}) =>
    handler(post(body, key === null ? {} : { "idempotency-key": key }), { params: Promise.resolve({ id }) });

  it("hands the command the validated params, body and headers", async () => {
    expect((await call('{"amount":5}')).status).toBe(200);
    expect(command).toHaveBeenCalledWith(expect.objectContaining({
      params: { id: "1" }, body: { amount: 5 }, headers: { "idempotency-key": "k" },
    }));
  });

  it.each([
    ["malformed JSON", "{", {}, "Invalid JSON body"],
    ["a body that is not an object", "[]", {}, "Invalid request body"],
    ["a body failing its schema", '{"amount":"5"}', {}, "Amount must be a number"],
    ["invalid route params", '{"amount":5}', { id: "x" }, "Invalid id"],
    ["invalid headers", '{"amount":5}', { key: null }, "Key required"],
  ])("refuses %s with a 400 before running the command", async (_, body, options, error) => {
    const response = await call(body, options);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error });
    expect(command).not.toHaveBeenCalled();
  });

  it("refuses a body over the size limit with a 413", async () => {
    const response = await call(JSON.stringify({ amount: 5, padding: "x".repeat(64) }));
    expect(response.status).toBe(413);
    expect(command).not.toHaveBeenCalled();
  });

  it("checks sign-in before reading the body", async () => {
    mocks.currentUser.mockResolvedValue(null);
    const signedIn = route({ signIn: "user", body: {}, run: command, refusals: {}, respond: () => Response.json({}), failure });
    expect((await signedIn(post("{"))).status).toBe(401);
  });

  it("validates search parameters", async () => {
    const paged = route({ signIn: "none", query: z.object({ page: z.coerce.number() }), run: command, refusals: {}, respond: () => Response.json({}), failure });
    await paged(new Request("http://localhost/api/test?page=2"));
    expect(command).toHaveBeenCalledWith(expect.objectContaining({ query: { page: 2 } }));
  });
});

describe("outcomes", () => {
  type Tried = { ok: true; value: number } | { ok: false; reason: "missing" } | { ok: false; reason: "too-low"; minimum: number } | { ok: false; reason: "busy" } | { ok: false; reason: "throttled"; retryAfter: number };
  const tried = vi.fn<() => Promise<Tried>>();
  const handler = route({
    signIn: "user",
    run: tried,
    refusals: {
      missing: [404, "Not found"],
      "too-low": ({ minimum }) => [400, `At least ${minimum}`],
      busy: [503, "Busy, try again"],
      throttled: ({ retryAfter }) => [429, "Slow down", { "Retry-After": String(retryAfter) }],
    },
    respond: ({ value }, { user }) => Response.json({ value, userId: user.id }, { status: 201 }),
    failure: { ...failure, context: ({ user }) => ({ userId: user?.id }) },
  });

  it("builds the success response from the success outcome", async () => {
    tried.mockResolvedValue({ ok: true, value: 7 });
    const response = await handler(post());
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ value: 7, userId: "user" });
  });

  it.each([
    [{ ok: false, reason: "missing" }, 404, "Not found"],
    [{ ok: false, reason: "too-low", minimum: 3 }, 400, "At least 3"],
    [{ ok: false, reason: "busy" }, 503, "Busy, try again"],
  ] as const)("answers the refusal %j through the table", async (refusal, status, error) => {
    tried.mockResolvedValue(refusal);
    const response = await handler(post());
    expect(response.status).toBe(status);
    await expect(response.json()).resolves.toEqual({ error });
  });

  it("requires the refusal table to answer every reason the command can report", () => {
    route({
      signIn: "none",
      run: tried,
      // @ts-expect-error -- "busy" has no answer
      refusals: { missing: [404, "Not found"], "too-low": [400, "Too low"], throttled: [429, "Slow down"] },
      respond: () => Response.json({}),
      failure,
    });
  });

  it("adds the headers a refusal answer names", async () => {
    tried.mockResolvedValue({ ok: false, reason: "throttled", retryAfter: 15 });
    const response = await handler(post());
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("15");
    await expect(response.json()).resolves.toEqual({ error: "Slow down" });
  });

  it("names only the refusals a route marks for its client to act on", async () => {
    const coded = route({
      signIn: "none",
      run: tried,
      refusals: { missing: [404, "Not found"], "too-low": [400, "Too low"], busy: [503, "Busy"], throttled: [429, "Slow down"] },
      codes: ["missing"],
      respond: () => Response.json({}),
      failure,
    });
    tried.mockResolvedValueOnce({ ok: false, reason: "missing" });
    await expect((await coded(post())).json()).resolves.toEqual({ error: "Not found", code: "missing" });
    tried.mockResolvedValueOnce({ ok: false, reason: "busy" });
    await expect((await coded(post())).json()).resolves.toEqual({ error: "Busy" });
  });

  it("only lets a route name a code for a reason its command reports", () => {
    route({
      signIn: "none",
      run: tried,
      refusals: { missing: [404, "Not found"], "too-low": [400, "Too low"], busy: [503, "Busy"], throttled: [429, "Slow down"] },
      // @ts-expect-error -- "gone" is not a reason the command reports
      codes: ["gone"],
      respond: () => Response.json({}),
      failure,
    });
  });

  it("logs an unexpected failure with its error and context and answers 500", async () => {
    const error = new Error("database unavailable");
    tried.mockRejectedValue(error);
    const response = await handler(post());
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: failure.message });
    expect(mocks.logError).toHaveBeenCalledWith("test.failed", error, { userId: "user" });
  });

  it("logs only the type of a private failure", async () => {
    const privateHandler = route({
      signIn: "none",
      run: tried,
      refusals: { missing: [404, "Not found"], "too-low": [400, "Too low"], busy: [503, "Busy"], throttled: [429, "Slow down"] },
      respond: () => Response.json({}),
      failure: { ...failure, private: true, context: () => ({ email: "buyer@example.com" }) },
    });
    tried.mockRejectedValue(new TypeError("provider rejected buyer@example.com"));
    const response = await privateHandler(post());
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: failure.message });
    expect(mocks.logWarn).toHaveBeenCalledExactlyOnceWith("test.failed", { errorType: "TypeError" });
    expect(mocks.logError).not.toHaveBeenCalled();
  });

  it("treats a thrown error that carries an HTTP status as an unexpected failure", async () => {
    const error = Object.assign(new Error("Slow down"), { status: 429, retryAfter: 15 });
    tried.mockRejectedValue(error);
    const response = await handler(post());
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: failure.message });
    expect(mocks.logError).toHaveBeenCalledWith("test.failed", error, { userId: "user" });
  });
});
