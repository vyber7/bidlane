import { globSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ currentUser: vi.fn(), database: vi.fn(), hash: vi.fn(), logError: vi.fn(), logWarn: vi.fn() }));
vi.mock("@/server/platform/native-repositories", () => ({
  getNativeRepositories: () => { mocks.database(); throw new Error("Unexpected native database access in this test"); },
  withNativeTransaction: () => { mocks.database(); throw new Error("Unexpected native transaction in this test"); },
}));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.currentUser }));
vi.mock("@/server/platform/logger", () => ({ logger: { error: mocks.logError, warn: mocks.logWarn } }));
vi.mock("bcrypt", () => ({ default: { hash: mocks.hash } }));

// Quotas answer their own outages, so they admit every request here.
vi.mock("@/server/quotas/abuse-limits", () => ({ checkAbuseLimit: async () => ({ ok: true }) }));

import { installFakeRealtime } from "@/server/realtime/testing";
import { installFakeEmail } from "@/server/email/testing";
import { emptyDraftPayload } from "@/domain/schemas/listing-draft";
import type { RouteContext, SignInPolicy } from "./route-adapter";

const correctionPhoto = "https://res.cloudinary.com/demo/image/upload/listing-abcdef0123456789abcdef01/detail.jpg";
const correctionDetails = {
  year: 2020, make: "Porsche", model: "911", miles: 100, location: "New York", description: "Updated description",
  reservePrice: null, vin: "", vehicleRecords: [], transmission: "Manual", drivetrain: "Rear-wheel drive",
  titleStatus: "Clean", serviceHistory: "Unknown", modifications: "None known", knownFlaws: "Paint chips", images: [correctionPhoto],
};

const listingId = "abcdef0123456789abcdef01";
const saveKey = "78f24991-f096-4e39-9a61-0eb03d28f1b6";
const token = "a".repeat(64);
const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body), headers });
const get = (query = "") => new Request(`http://localhost/api${query}`);

type Endpoint = {
  signIn: SignInPolicy;
  /** The route reads its body as a bounded JSON object. */
  jsonBody?: boolean;
  /** A request the command accepts, so that the unavailable database fails it. Omitted for routes that do no fallible work. */
  valid?: () => Request;
  /** An unexpected failure logs only the error's type. */
  private?: boolean;
};

const read = (signIn: SignInPolicy, query = ""): Endpoint => ({ signIn, valid: () => get(query) });
const write = (signIn: SignInPolicy, body: unknown, headers?: Record<string, string>): Endpoint => ({ signIn, jsonBody: true, valid: () => json(body, headers) });

/** Every API route handler built with the route adapter. A new route must be added here. */
const endpoints: Record<string, Endpoint> = {
  "PATCH account/saved-searches": { ...write("user", { search: { query: "911", noReserve: false }, saved: true }), private: true },
  "PATCH account/notification-preferences": write("user", { outbidEmailsEnabled: true }),
  "PATCH account/profile": write("user", { name: "Driver", image: "" }),
  "POST account/marketplace-registration": { ...write("verified", { action: "details", legalName: "Driver", phone: "+12025550123", revision: null }), private: true },
  "POST account/verify-email": { ...read("user"), private: true },
  "PATCH admin/listings/[id]/featured": write("admin", { isFeatured: true }),
  "POST admin/listings/[id]/review": write("admin", { revision: 1, decision: "APPROVED" }),
  "PATCH admin/reports": { ...write("admin", { id: `${listingId}:${listingId}:1`, revision: 0, action: "review" }), private: true },
  "POST admin/sanctions": { ...write("admin", { action: "lift", decision: listingId, grounds: "Review complete", confirmed: true }), private: true },
  "POST listing/[id]/reports": { ...write("user", { number: 1, category: "unresponsive", description: "No response." }), private: true },
  "GET admin/overview": read("admin"),
  "POST auction-finalize": write("none", { listingId }),
  "POST auction-open": write("none", { listingId }),
  "DELETE auction-start": write("user", { listingId, scheduleId: saveKey }),
  "POST auction-start": write("user", { listingId, startingBid: 0, bidIncrement: 10, endTime: "2099-01-01T00:00:00.000Z" }),
  "GET cloudinary-images": read("none", `?folder=listing-${listingId}`),
  "POST comments": write("user", { listingId, comment: "Great car" }, { "Idempotency-Key": "contract-test-key-0002" }),
  "POST contact": {
    ...write("none", { name: "Driver", email: "driver@example.com", topic: "General question", message: "Hello", submissionId: saveKey }),
    private: true,
  },
  "GET cron/completion-reminders": read("scheduled-job"),
  "GET cron/ending-soon-reminders": read("scheduled-job"),
  "GET cron/start-auctions": read("scheduled-job"),
  "GET cron/finalize-auctions": read("scheduled-job"),
  "GET cron/send-notification-emails": { ...read("scheduled-job"), private: true },
  "GET cron/send-recovery-emails": { ...read("scheduled-job"), private: true },
  // Accepts a batch array, and only writes to the log.
  "POST csp-report": { signIn: "none" },
  "POST forgot-password": { ...write("none", { email: "driver@example.com" }), private: true },
  "POST listing-drafts": write("user", { id: listingId, saveKey, payload: emptyDraftPayload }),
  "GET listing-drafts/[id]": read("user"),
  "PATCH listing-drafts/[id]": write("user", { revision: 1, saveKey, payload: emptyDraftPayload }),
  "DELETE listing-drafts/[id]": write("user", { revision: 1 }),
  "POST listing-view": write("none", { listingId }),
  "PATCH listing/[id]": write("user", { revision: 1, correctionKey: "correction-key-0001", data: correctionDetails, coverImage: correctionPhoto }),
  "GET listing/[id]/completion": { ...read("user"), private: true },
  "PATCH listing/[id]/completion": { ...write("user", { step: "payment", completed: true }), private: true },
  "POST listing/[id]/relist": { ...write("user", {}), private: true },
  "POST new-listing": { ...write("user", { draftId: listingId, revision: 1 }), private: true },
  "GET notifications": read("user"),
  "PATCH notifications": write("user", { ids: [listingId] }),
  "POST place-bid": write("user", { listingId, bidAmount: 100 }, { "Idempotency-Key": "contract-test-key-0001" }),
  "POST register": write("none", { name: "Driver", email: "driver@example.com", password: "a long password" }),
  "POST reset-password": { ...write("none", { token, password: "a long password", confirmPassword: "a long password" }), private: true },
  "POST update-watchlist": write("user", { listingId, watching: true }),
  // A static readiness contract.
  "GET uploads": { signIn: "none" },
  "POST uploads": read("user"),
  "POST verify-email": { ...write("none", { token }), private: true },
};

/** Handlers that answer in another party's protocol instead of the adapter's. */
const ownProtocol = ["GET auth/[...nextauth]", "POST auth/[...nextauth]", "POST pusher/auth"];

type Handler = (request: Request, context: RouteContext) => Promise<Response>;
const handlers = new Map<string, Handler>();
for (const file of globSync("**/route.ts", { cwd: import.meta.dirname })) {
  const path = dirname(file).replaceAll("\\", "/");
  const routeModule: Record<string, unknown> = await import(/* @vite-ignore */ join(import.meta.dirname, file));
  for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    if (method in routeModule) handlers.set(`${method} ${path}`, routeModule[method] as Handler);
  }
}

const context = { params: Promise.resolve({ id: listingId }) };
const cases = Object.entries(endpoints).map(([name, endpoint]) => ({
  name, ...endpoint, call: (request: Request) => handlers.get(name)!(request, context),
}));
const named = (keep: (endpoint: Endpoint) => unknown) => cases.filter(keep);

let cleanups: Array<() => void> = [];
afterEach(() => {
  cleanups.forEach((cleanup) => cleanup());
  vi.unstubAllEnvs();
});
beforeEach(() => {
  cleanups = [installFakeRealtime().uninstall, installFakeEmail().uninstall];
  vi.clearAllMocks();
  vi.stubEnv("CRON_SECRET", "");
  vi.stubEnv("NEXTAUTH_SECRET", "auth-test");
  vi.stubEnv("NEXTAUTH_URL", "https://bidlane.test");
  mocks.currentUser.mockResolvedValue({ id: "user", email: "user@example.com", emailVerified: null, role: "ADMIN" });
});

const expectNoWork = () => {
  expect(mocks.database).not.toHaveBeenCalled();
  expect(mocks.hash).not.toHaveBeenCalled();
};
async function expectRefusal(response: Response, status: number, error: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toContain("application/json");
  await expect(response.json()).resolves.toEqual({ error });
  expectNoWork();
}
const verified = { id: "user", email: "user@example.com", emailVerified: new Date("2026-01-01"), role: "ADMIN" };

it("covers every API route handler", () => {
  expect([...handlers.keys()].sort()).toEqual([...Object.keys(endpoints), ...ownProtocol].sort());
});

describe("sign-in", () => {
  it.each(named(({ signIn }) => signIn === "user" || signIn === "verified" || signIn === "admin"))("$name refuses a signed-out request before reading the body", async ({ call, jsonBody }) => {
    mocks.currentUser.mockResolvedValue(null);
    await expectRefusal(await call(jsonBody ? json("{") : get()), 401, "Please sign in to continue.");
  });

  it.each(named(({ signIn }) => signIn === "admin"))("$name refuses a user who is not an administrator", async ({ call, valid }) => {
    mocks.currentUser.mockResolvedValue({ ...verified, role: "USER" });
    await expectRefusal(await call(valid!()), 403, "Admin access required.");
  });

  it.each(named(({ signIn }) => signIn === "scheduled-job"))("$name refuses a request without the scheduled-job secret", async ({ call }) => {
    await expectRefusal(await call(get()), 401, "Unauthorized");
  });
});

describe.each(named(({ jsonBody }) => jsonBody))("$name request bodies", ({ call }) => {
  beforeEach(() => mocks.currentUser.mockResolvedValue(verified));

  it.each([["{", "Invalid JSON body"], ["null", "Invalid request body"], ["[]", "Invalid request body"], ['"text"', "Invalid request body"]])("refuses %s", async (body, error) => {
    await expectRefusal(await call(new Request("http://localhost/api", { method: "POST", body })), 400, error);
  });

  it("refuses an oversized body", async () => {
    await expectRefusal(await call(json({ padding: "x".repeat(300 * 1024) })), 413, "Request body is too large.");
  });
});

it("refuses an oversized CSP report in the same way", async () => {
  await expectRefusal(await handlers.get("POST csp-report")!(json({ padding: "x".repeat(300 * 1024) }), context), 413, "Request body is too large.");
});

describe("unexpected failures", () => {
  it.each(named(({ valid }) => valid))("$name logs the failure and answers with a JSON error", async ({ name, call, valid, signIn, private: withoutDetails }) => {
    // Every account may act, except that a verified email needs no verification message.
    if (name !== "POST account/verify-email") mocks.currentUser.mockResolvedValue(verified);
    const request = valid!();
    if (signIn === "scheduled-job") {
      vi.stubEnv("CRON_SECRET", "job-secret");
      request.headers.set("authorization", "Bearer job-secret");
    }
    const response = await call(request);
    expect(mocks.database).toHaveBeenCalled();
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/json");
    await expect(response.json()).resolves.toEqual({ error: expect.any(String) });
    if (withoutDetails) {
      expect(mocks.logError).not.toHaveBeenCalled();
      expect(mocks.logWarn).toHaveBeenCalledExactlyOnceWith(expect.any(String), { errorType: "Error" });
    } else {
      expect(mocks.logError).toHaveBeenCalledOnce();
      const [event, error] = mocks.logError.mock.calls[0];
      expect(event).toEqual(expect.any(String));
      expect(error).toEqual(expect.objectContaining({ message: expect.stringContaining("Unexpected native") }));
    }
  });
});
