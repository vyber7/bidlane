import type { Listing } from "@/domain/types/database";

export type FailureCategory = NonNullable<Listing["handoffFailureCategory"]>;

export const failureCategories = {
  buyerNonpayment: "Buyer failed to pay",
  sellerRefusal: "Seller refused to complete the sale",
  vehicleMisrepresentation: "Vehicle misrepresentation",
  paymentReversal: "Payment reversal",
  mutualWithdrawal: "Mutual withdrawal",
  other: "Other",
} satisfies Record<FailureCategory, string>;

export function isFailureCategory(value: unknown): value is FailureCategory {
  return typeof value === "string" && Object.hasOwn(failureCategories, value);
}
