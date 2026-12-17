// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ReportActions from "./ReportActions";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("never carries an internal draft into the message visible to the reporter", async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", send);
  render(<ReportActions id="case" revision={2} vehicle="2021 Porsche Cayman" canDeclare={false} />);
  expect(screen.queryByRole("button", { name: "Start Review" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add Internal Note" }));
  fireEvent.change(screen.getByLabelText(/Admins only/), { target: { value: "Internal details" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Resolve Report" }));
  const text = screen.getByLabelText(/Visible to the reporter/);
  const confirm = screen.getByRole("button", { name: "Confirm Resolution" });
  expect(text).toHaveProperty("value", "");
  expect(confirm).toHaveProperty("disabled", true);
  fireEvent.change(text, { target: { value: "Pickup rescheduled." } });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await screen.findByText("Report updated.");
  expect(send).toHaveBeenCalledOnce();
  expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ id: "case", revision: 2, action: "resolve", resolution: "Pickup rescheduled." });
  expect(refresh).toHaveBeenCalledOnce();
});

it("preserves an unsaved note on a conflicting admin action", async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ error: "Report changed." }, { status: 409 }));
  vi.stubGlobal("fetch", send);
  render(<ReportActions id="case" revision={0} vehicle="2021 Porsche Cayman" canDeclare={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Add Internal Note" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Called buyer." } });
  fireEvent.click(screen.getByRole("button", { name: "Save Note" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Report changed.");
  expect(screen.getByRole("textbox")).toHaveProperty("value", "Called buyer.");
  expect(refresh).not.toHaveBeenCalled();
  expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ id: "case", revision: 0, action: "note", note: "Called buyer." });
});

describe("Failure declaration", () => {
  const vehicle = "2021 Porsche Cayman";
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  });

  function fillDeclaration() {
    fireEvent.click(screen.getByRole("button", { name: "Resolve and Declare Failed Handoff" }));
    const review = screen.getByRole("button", { name: "Review Declaration" });
    expect(review).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText(/Resolution · Visible to the reporter/), { target: { value: " The sale cannot proceed. " } });
    fireEvent.change(screen.getByLabelText(/Failure category/), { target: { value: "paymentReversal" } });
    expect(review).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText(/Explanation/), { target: { value: " Bank confirmed the reversal. " } });
    expect(review).toHaveProperty("disabled", false);
    return review;
  }

  it("is offered beside Resolve Report only while the Handoff can still fail", () => {
    render(<ReportActions id="case" revision={0} vehicle={vehicle} canDeclare={false} />);
    expect(screen.getByRole("button", { name: "Resolve Report" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resolve and Declare Failed Handoff" })).toBeNull();
    cleanup();
    render(<ReportActions id="case" revision={0} vehicle={vehicle} canDeclare />);
    expect(screen.getByRole("button", { name: "Resolve Report" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Resolve and Declare Failed Handoff" }));
    expect(screen.getAllByRole("option").map(option => option.textContent)).toEqual([
      "Choose a category", "Buyer failed to pay", "Seller refused to complete the sale", "Vehicle misrepresentation",
      "Payment reversal", "Mutual withdrawal", "Other",
    ]);
  });

  it("asks for a separate confirmation naming the vehicle and every permanent consequence, and Cancel sends nothing", async () => {
    const send = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", send);
    render(<ReportActions id="case" revision={1} vehicle={vehicle} canDeclare />);
    fireEvent.click(fillDeclaration());
    const dialog = within(screen.getByRole("dialog", { name: `Declare a Failed Handoff for the ${vehicle}?` }));
    const consequences = screen.getByRole("dialog").textContent;
    for (const text of [/permanent/i, /read-only/i, /reminders stop/i, /buyer and seller/i, /relist/]) expect(consequences).toMatch(text);
    expect(document.activeElement).toBe(dialog.getByRole("button", { name: "Cancel" }));
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Explanation/)).toHaveProperty("value", " Bank confirmed the reversal. ");

    fireEvent.click(screen.getByRole("button", { name: "Review Declaration" }));
    const confirm = screen.getByRole("button", { name: "Declare Failed Handoff" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await screen.findByText("Report updated.");
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({
      id: "case", revision: 1, action: "resolve-and-declare-failure", confirmed: true,
      resolution: "The sale cannot proceed.", category: "paymentReversal", explanation: "Bank confirmed the reversal.",
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("drops an open declaration when another report has already failed the Handoff", () => {
    const { rerender } = render(<ReportActions id="case" revision={1} vehicle={vehicle} canDeclare />);
    fillDeclaration();
    rerender(<ReportActions id="case" revision={1} vehicle={vehicle} canDeclare={false} />);
    expect(screen.queryByLabelText(/Explanation/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Resolve Report" }));
    expect(screen.getByLabelText(/Visible to the reporter/)).toHaveProperty("value", "");
  });

  it.each([
    ["a stale report", () => Promise.resolve(Response.json({ error: "This report has changed or is unavailable." }, { status: 409 }))],
    ["a lost response", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("reloads the authoritative queue after %s", async (_, outcome) => {
    vi.stubGlobal("fetch", vi.fn(outcome));
    render(<ReportActions id="case" revision={1} vehicle={vehicle} canDeclare />);
    fireEvent.click(fillDeclaration());
    fireEvent.click(screen.getByRole("button", { name: "Declare Failed Handoff" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/changed|confirm/);
    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
