import { describe, expect, it } from "vitest";
import { allSellerSteps, sellerReadiness } from "./SellerReadiness";

const ready = { emailVerified: true, missingSteps: [], registrationRequired: true, restricted: false };

describe("seller readiness", () => {
  it("lets a registered, unrestricted seller submit", () => {
    expect(sellerReadiness(ready)).toEqual({ remaining: [], blocked: false });
  });

  it("names every missing step in Profile's order, starting with email", () => {
    expect(sellerReadiness({ ...ready, emailVerified: false, missingSteps: allSellerSteps }).remaining).toEqual([
      "verify your email", "provide your full legal name privately", "confirm your mobile number by SMS", "accept the seller agreement",
    ]);
  });

  it("blocks for missing registration only once registration is required", () => {
    expect(sellerReadiness({ ...ready, missingSteps: ["phone"] }).blocked).toBe(true);
    expect(sellerReadiness({ ...ready, missingSteps: ["phone"], registrationRequired: false }).blocked).toBe(false);
  });

  it("always blocks for unverified email or a selling restriction", () => {
    expect(sellerReadiness({ ...ready, registrationRequired: false, emailVerified: false }).blocked).toBe(true);
    expect(sellerReadiness({ ...ready, restricted: true })).toEqual({ remaining: [], blocked: true });
  });
});
