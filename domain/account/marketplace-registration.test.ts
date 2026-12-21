import { describe, expect, it } from "vitest";
import { agreements, contactSteps, missingSteps, phoneVerified, registeredAs, type RegistrationProgress } from "./marketplace-registration";

const progress = (changes: Partial<RegistrationProgress> = {}): RegistrationProgress => ({
  legalName: "", destination: "", revision: null, verified: false, accepted: { bidder: false, seller: false }, challenge: null, ...changes,
});

describe("the steps both registrations share", () => {
  it("lists the legal name, email and phone in Profile's order", () => {
    expect(contactSteps(progress(), false)).toEqual([["legal-name", false], ["email", false], ["phone", false]]);
    expect(contactSteps(progress({ legalName: "  ", verified: true }), false)).toEqual([["legal-name", false], ["email", false], ["phone", true]]);
    expect(contactSteps(progress({ legalName: "Taylor Seller", verified: true }), true)).toEqual([["legal-name", true], ["email", true], ["phone", true]]);
  });
});

describe("the steps a role still needs", () => {
  it("adds only that role's agreement to the shared steps", () => {
    expect(missingSteps(progress(), "seller", false)).toEqual(["legal-name", "email", "phone", "seller-agreement"]);
    const contact = progress({ legalName: "Taylor", verified: true, accepted: { bidder: true, seller: false } });
    expect(missingSteps(contact, "seller", true)).toEqual(["seller-agreement"]);
    expect(missingSteps(contact, "bidder", true)).toEqual([]);
  });
});

describe("phone verification", () => {
  it("needs a stored number and a verification time", () => {
    expect(phoneVerified({ phone: "+12025550123", phoneVerifiedAt: new Date() })).toBe(true);
    expect(phoneVerified({ phone: " ", phoneVerifiedAt: new Date() })).toBe(false);
    expect(phoneVerified({ phone: "+12025550123", phoneVerifiedAt: null })).toBe(false);
    expect(phoneVerified(null)).toBe(false);
  });

  it("is part of every complete registration", () => {
    const record = { legalName: "Taylor", phone: "+12025550123", sellerAgreementVersion: agreements.seller.version, sellerAcceptedAt: new Date() };
    expect(registeredAs({ ...record, phoneVerifiedAt: new Date() }, "seller")).toBe(true);
    expect(registeredAs({ ...record, phoneVerifiedAt: null }, "seller")).toBe(false);
  });
});
