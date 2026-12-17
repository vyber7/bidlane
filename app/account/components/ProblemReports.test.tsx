// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProblemReport } from "@/domain/listing/problem-report";
import ProblemReports from "./ProblemReports";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const report: ProblemReport = {
  listingId: "listing", category: "unpaid", description: "Payment is overdue.", number: 1,
  createdAt: "2026-10-02T15:00:00Z", status: "open", resolution: null, resolvedAt: null,
};
beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("lets a seller retry the same report without losing the description or duplicating it", async () => {
  const send = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json({ report }));
  vi.stubGlobal("fetch", send);
  render(<ProblemReports listingId="listing" role="seller" reports={[]} />);
  fireEvent.click(screen.getByRole("button", { name: "Report a Problem" }));
  expect(screen.queryByRole("option", { name: /Seller refuses/ })).toBeNull();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "unpaid" } });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: report.description } });
  fireEvent.click(screen.getByRole("button", { name: "Submit Report" }));
  expect(await screen.findByRole("alert")).toBeDefined();
  expect(screen.getByRole("textbox")).toHaveProperty("value", report.description);
  fireEvent.click(screen.getByRole("button", { name: "Submit Report" }));
  expect(await screen.findByText("Submitted")).toBeDefined();
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  expect(JSON.parse(send.mock.calls[1][1].body)).toEqual({ category: "unpaid", number: 1, description: report.description });
  expect(screen.queryByRole("button", { name: "Report a Problem" })).toBeNull();
  expect(refresh).toHaveBeenCalledOnce();
});

it("keeps a report visible during review and allows another after resolution", async () => {
  const { rerender } = render(<ProblemReports listingId="listing" role="seller" reports={[{ ...report, status: "reviewing" }]} />);
  expect(screen.queryByRole("button", { name: "Report a Problem" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Refresh Status" }));
  expect(refresh).toHaveBeenCalledOnce();
  const resolved = { ...report, status: "resolved", resolution: "Payment confirmed." } as const;
  rerender(<ProblemReports listingId="listing" role="seller" reports={[resolved]} />);
  expect(screen.getByText(resolved.resolution)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Report a Problem" }));
  const send = vi.fn().mockResolvedValue(Response.json({ report: { ...report, number: 2 } }));
  vi.stubGlobal("fetch", send);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: report.category } });
  fireEvent.change(screen.getByRole("textbox"), { target: { value: report.description } });
  fireEvent.click(screen.getByRole("button", { name: "Submit Report" }));
  expect(await screen.findByText("Submitted")).toBeDefined();
  expect(JSON.parse(send.mock.calls[0][1].body).number).toBe(2);
  expect(document.getElementById("report-listing-1")?.textContent).toContain(resolved.resolution);
  expect(document.getElementById("report-listing-2")?.textContent).toContain("Submitted");
});
