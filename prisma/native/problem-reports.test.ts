import { ObjectId } from "mongodb";
import { expect, it } from "vitest";
import { failureDecision } from "./problem-reports";

const decision = {
  reportId: "sale:buyer:1", adminId: new ObjectId(), at: new Date("2026-01-01"),
  category: "paymentReversal", explanation: "The transfer was reversed.",
} as const;

it("records one decision time and category while keeping the reason and actor in private Resolution history", () => {
  const { listing, history } = failureDecision(decision);
  expect(listing).toStrictEqual({ handoffFailedAt: decision.at, handoffFailureCategory: "paymentReversal" });
  expect(history).toStrictEqual({
    action: "resolve", adminId: decision.adminId, at: decision.at,
    failure: { reportId: decision.reportId, category: "paymentReversal", explanation: decision.explanation },
  });
});

it("requires a private explanation even for Other", () => {
  expect(() => failureDecision({ ...decision, category: "other", explanation: "  " })).toThrow(/explanation/);
});
