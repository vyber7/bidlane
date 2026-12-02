import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ currentUser: vi.fn(), database: vi.fn(), hash: vi.fn(), finalize: vi.fn(), logError: vi.fn() }));
vi.mock("@/server/platform/native-repositories", () => ({
  getNativeRepositories: () => { mocks.database(); throw new Error("Unexpected native database access in this test"); },
  withNativeTransaction: () => { mocks.database(); throw new Error("Unexpected native transaction in this test"); },
}));
vi.mock("@/server/queries/getCurrentUser", () => ({ default: mocks.currentUser }));
vi.mock("@/server/auction/auction-finalization", () => ({ finalizeAuction: mocks.finalize }));
vi.mock("@/server/platform/logger", () => ({ logger: { error: mocks.logError, warn: vi.fn() } }));
vi.mock("bcrypt", () => ({ default: { hash: mocks.hash } }));

import { installFakeRealtime } from "@/server/realtime/testing";
import { POST as bid } from "./place-bid/route";
import { POST as start } from "./auction-start/route";
import { POST as finalize } from "./auction-finalize/route";
import { POST as comments } from "./comments/route";
import { POST as watchlist } from "./update-watchlist/route";
import { POST as listing } from "./new-listing/route";
import { POST as register } from "./register/route";
import { POST as forgotPassword } from "./forgot-password/route";
import { POST as resetPassword } from "./reset-password/route";
import { POST as verifyEmail } from "./verify-email/route";
import { PATCH as profile } from "./account/profile/route";
import { PATCH as preferences } from "./account/notification-preferences/route";
import { POST as views } from "./listing-view/route";
import { PATCH as correction } from "./listing/[id]/route";

const correctionPhoto = "https://res.cloudinary.com/demo/image/upload/listing-abcdef0123456789abcdef01/detail.jpg";
const correctionDetails = {
  year: 2020, make: "Porsche", model: "911", miles: 100, location: "New York", description: "Updated description",
  reservePrice: null, vin: "", vehicleRecords: [], transmission: "Manual", drivetrain: "Rear-wheel drive",
  titleStatus: "Clean", serviceHistory: "Unknown", modifications: "None known", knownFlaws: "Paint chips", images: [correctionPhoto],
};

const listingId = "abcdef0123456789abcdef01";
const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body), headers });

type Endpoint = {
  name: string;
  handler: (request: Request) => Promise<Response>;
  authenticated?: boolean;
  /** Routes built with the route adapter, and a request their command accepts. */
  adapted?: { valid: () => Request };
};

const endpoints: Endpoint[] = [
  { name: "bidding", handler: bid, authenticated: true, adapted: { valid: () => json({ listingId, bidAmount: 100 }, { "Idempotency-Key": "contract-test-key-0001" }) } },
  { name: "auction start", handler: start, authenticated: true, adapted: { valid: () => json({ listingId, startingBid: 0, bidIncrement: 10, endTime: "2099-01-01T00:00:00.000Z" }) } },
  { name: "auction finalization", handler: finalize },
  { name: "comments", handler: comments, authenticated: true },
  { name: "watchlists", handler: watchlist, authenticated: true, adapted: { valid: () => json({ listingId, watching: true }) } },
  { name: "listing submission", handler: listing, authenticated: true },
  { name: "registration", handler: register },
  { name: "forgotten passwords", handler: forgotPassword },
  { name: "password resets", handler: resetPassword, adapted: { valid: () => json({ token: "a".repeat(64), password: "a long password", confirmPassword: "a long password" }) } },
  { name: "email verification", handler: verifyEmail, adapted: { valid: () => json({ token: "a".repeat(64) }) } },
  { name: "notification preferences", handler: preferences, authenticated: true, adapted: { valid: () => json({ outbidEmailsEnabled: true }) } },
  { name: "profiles", handler: profile, authenticated: true, adapted: { valid: () => json({ name: "Driver", image: "" }) } },
  { name: "listing views", handler: views },
  {
    name: "listing corrections",
    handler: (request) => correction(request, { params: Promise.resolve({ id: listingId }) }),
    authenticated: true,
    adapted: { valid: () => json({ revision: 1, data: correctionDetails, coverImage: correctionPhoto }) },
  },
];

let uninstallRealtime = () => {};
afterEach(() => uninstallRealtime());
beforeEach(() => {
  uninstallRealtime = installFakeRealtime().uninstall;
  vi.clearAllMocks();
  mocks.currentUser.mockResolvedValue({ id: "user", email: "user@example.com" });
});

describe.each(endpoints)("$name request errors", ({ handler, authenticated, adapted }) => {
  it.each(["{", "null", "[]", '"text"'])("rejects body %s with JSON and no database work", async (body) => {
    const response = await handler(new Request("http://localhost/api", { method: "POST", body }));
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain("application/json");
    await expect(response.json()).resolves.toEqual({ error: body === "{" ? "Invalid JSON body" : "Invalid request body" });
    expect(mocks.database).not.toHaveBeenCalled();
    expect(mocks.hash).not.toHaveBeenCalled();
    expect(mocks.finalize).not.toHaveBeenCalled();
  });

  it("refuses an oversized body with JSON and no database work", async () => {
    const response = await handler(new Request("http://localhost/api", { method: "POST", body: JSON.stringify({ padding: "x".repeat(300 * 1024) }) }));
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({ error: "Request body is too large." });
    expect(mocks.database).not.toHaveBeenCalled();
  });

  if (authenticated) {
    it("checks authentication before parsing a body", async () => {
      mocks.currentUser.mockResolvedValue(null);
      const response = await handler(new Request("http://localhost/api", { method: "POST", body: "{" }));
      expect(response.status).toBe(401);
      const payload: unknown = await response.json();
      expect(payload).toEqual(adapted ? { error: "Please sign in to continue." } : { error: expect.any(String) });
      expect(mocks.database).not.toHaveBeenCalled();
    });
  }

  if (adapted) {
    it("logs an unexpected failure with its error and answers 500 with JSON", async () => {
      const response = await handler(adapted.valid());
      expect(mocks.database).toHaveBeenCalled();
      expect(response.status).toBe(500);
      expect(response.headers.get("content-type")).toContain("application/json");
      await expect(response.json()).resolves.toEqual({ error: expect.any(String) });
      expect(mocks.logError).toHaveBeenCalledOnce();
      const [event, error] = mocks.logError.mock.calls[0];
      expect(event).toEqual(expect.any(String));
      expect(error).toEqual(expect.objectContaining({ message: expect.stringContaining("Unexpected native") }));
    });
  }
});
