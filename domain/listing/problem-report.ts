import type { TransactionRole } from "./transaction-completion";

export const problemCategories = {
  unresponsive: "No response from the other party",
  unpaid: "Buyer hasn't paid",
  refused: "Seller refuses to complete the sale",
  condition: "Vehicle differs from the listing",
  payment: "Other payment problem",
  paperwork: "Paperwork problem",
  pickup: "Pickup or transport problem",
  other: "Other",
};

export type ProblemCategory = keyof typeof problemCategories;

export function canReportCategory(role: TransactionRole, category: ProblemCategory) {
  if (category === "unpaid") return role === "seller";
  if (category === "refused" || category === "condition") return role === "buyer";
  return true;
}

export const reportStatuses = { open: "Submitted", reviewing: "In review", resolved: "Resolved" };
export const reportTextLimit = 2000;

export function reportAnchor(listingId: string, number: number) {
  return `report-${listingId}-${number}`;
}

/** The reporter's private view. Staff notes and identities never travel with it. */
export type ProblemReport = {
  listingId: string;
  number: number;
  category: ProblemCategory;
  description: string;
  status: keyof typeof reportStatuses;
  createdAt: string;
  resolution: string | null;
  resolvedAt: string | null;
};
