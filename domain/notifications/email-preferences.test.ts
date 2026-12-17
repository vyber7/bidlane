import { describe, expect, it } from "vitest";
import {
  defaultEmailPreferences,
  emailPreferences,
  readEmailPreference,
  readEmailPreferences,
} from "./email-preferences";

describe("Email preferences", () => {
  it("turns on outbid, ending-soon, listing review and auction result emails by default and asks for opt-in to the rest", () => {
    expect(defaultEmailPreferences).toEqual({
      outbidEmailsEnabled: true,
      endingSoonEmailsEnabled: true,
      reviewEmailsEnabled: true,
      auctionStartEmailsEnabled: false,
      savedSearchEmailsEnabled: false,
      completionEmailsEnabled: false,
      auctionResultEmailsEnabled: true,
    });
    expect(emailPreferences).toEqual(Object.keys(defaultEmailPreferences));
  });

  describe.each(emailPreferences)("%s", (key) => {
    it.each([undefined, null])("reads %s as its default", (value) => {
      expect(readEmailPreference(key, value)).toBe(defaultEmailPreferences[key]);
    });

    it.each([true, false])("keeps a stored %s", (value) => {
      expect(readEmailPreference(key, value)).toBe(value);
    });

    it.each(["true", "false", 0, 1, {}])("reads a corrupt %j as off", (value) => {
      expect(readEmailPreference(key, value)).toBe(false);
    });
  });

  it("reads every Email preference of a stored User, defaulting the ones it lacks and ignoring other fields", () => {
    const user = { email: "buyer@example.com", outbidEmailsEnabled: false, auctionStartEmailsEnabled: true, reviewEmailsEnabled: null };
    expect(readEmailPreferences(user)).toEqual({
      ...defaultEmailPreferences,
      outbidEmailsEnabled: false,
      auctionStartEmailsEnabled: true,
    });
  });

  it("reads a corrupt Email preference as off without affecting the others", () => {
    expect(readEmailPreferences({ outbidEmailsEnabled: "yes", savedSearchEmailsEnabled: "yes" })).toEqual({
      ...defaultEmailPreferences,
      outbidEmailsEnabled: false,
      savedSearchEmailsEnabled: false,
    });
  });
});
