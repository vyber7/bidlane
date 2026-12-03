import { describe, expect, it } from "vitest";
import { listingTitle } from "./listing-display";

describe("listing title", () => {
  it("names a Listing by year, make and model as entered", () => {
    expect(listingTitle({ year: 2020, make: "porsche", model: "911 Carrera" })).toBe("2020 porsche 911 Carrera");
  });

  it("names a Draft by the parts entered so far", () => {
    expect(listingTitle({ year: "", make: "Porsche", model: "" })).toBe("Porsche");
    expect(listingTitle({ year: "1973", make: " ", model: "911" })).toBe("1973 911");
  });

  it("calls a Draft with no title yet an untitled vehicle", () => {
    expect(listingTitle({ year: "", make: "", model: "" })).toBe("Untitled vehicle");
  });

  it("can capitalise the make and model for headings", () => {
    expect(listingTitle({ year: 2020, make: "porsche", model: "911 carrera" }, { capitalized: true })).toBe("2020 Porsche 911 carrera");
  });
});
