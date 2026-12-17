import { expect, it } from "vitest";
import { reportActionSchema } from "./problem-report";

const decision = {
  action: "resolve-and-declare-failure", id: "abcdef0123456789abcdef01:abcdef0123456789abcdef02:1",
  revision: 0, resolution: "  Case closed. ", category: "other", explanation: "  Private evidence  ", confirmed: true,
};

it.each(["buyerNonpayment", "sellerRefusal", "vehicleMisrepresentation", "paymentReversal", "mutualWithdrawal", "other"])(
  "requires a Resolution separate from the Failure reason for %s", category => {
    expect(reportActionSchema.parse({ ...decision, category })).toEqual({
      ...decision, category, resolution: "Case closed.", explanation: "Private evidence",
    });
  },
);

it.each([
  { action: "declare-failure" }, { action: "resolve" }, { id: undefined }, { revision: undefined },
  { revision: -1 }, { confirmed: undefined }, { confirmed: false }, { confirmed: "true" },
  { category: "pickup" }, { category: undefined }, { explanation: " " }, { explanation: undefined },
  { resolution: " " }, { resolution: undefined }, { listingId: "other" },
])("rejects incomplete or standalone Failure declarations %j", fields => {
  expect(reportActionSchema.safeParse({ ...decision, ...fields }).success).toBe(false);
});
