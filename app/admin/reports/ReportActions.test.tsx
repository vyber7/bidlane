// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ReportActions from "./ReportActions";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("never carries an internal draft into the message visible to the reporter", async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", send);
  render(<ReportActions id="case" revision={2} />);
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
  render(<ReportActions id="case" revision={0} />);
  fireEvent.click(screen.getByRole("button", { name: "Add Internal Note" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Called buyer." } });
  fireEvent.click(screen.getByRole("button", { name: "Save Note" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Report changed.");
  expect(screen.getByRole("textbox")).toHaveProperty("value", "Called buyer.");
  expect(refresh).not.toHaveBeenCalled();
  expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ id: "case", revision: 0, action: "note", note: "Called buyer." });
});
