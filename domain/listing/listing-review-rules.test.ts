import { describe, expect, it } from "vitest";
import { reviewLabel } from "./listing-review-rules";

describe("Review labels", () => {
  it.each([[null, "Awaiting review"], ["PENDING", "Awaiting review"], ["APPROVED", "Approved"], ["CHANGES_REQUESTED", "Changes requested"]] as const)("labels %s as %s", (reviewStatus, label) => {
    expect(reviewLabel({ reviewStatus })).toBe(label);
  });
});
