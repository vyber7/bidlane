// @vitest-environment jsdom
import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import DecisionForm from "./DecisionForm";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("previews schedule cancellations and keeps grounds private until confirmed", async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", send);
  render(
    <DecisionForm
      report="case"
      account={{
        name: "Sam",
        role: "seller",
        id: "seller",
        active: [],
        revisions: { bidding: null, selling: null },
        schedules: [{ key: "key", title: "Porsche" }],
      }}
    />,
  );
  fireEvent.click(screen.getByText("Restrict Selling"));
  fireEvent.change(screen.getByLabelText("Private grounds"), { target: { value: "Evidence" } });
  fireEvent.change(screen.getByLabelText("Message to participant"), { target: { value: "Contact us" } });
  fireEvent.click(screen.getByLabelText("Until lifted"));
  fireEvent.click(screen.getByText("Review Decision"));
  expect(screen.getByText("Porsche")).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Confirm Restriction"));
  await screen.findByText("Decision saved.");
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({
    target: "seller",
    scope: "selling",
    message: "Contact us",
    grounds: "Evidence",
    schedules: ["key"],
    confirmed: true,
  });
});

it("discards an unconfirmed lift without sending grounds or changing the account", () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  render(<DecisionForm decision="ref" scope="selling" target="seller" />);
  fireEvent.click(screen.getByText("Lift Restriction"));
  fireEvent.change(screen.getByLabelText("Private grounds"), { target: { value: "New evidence" } });
  fireEvent.click(screen.getByText("Review Decision"));
  expect(screen.getByText("Confirm Lift")).toBeTruthy();
  fireEvent.click(screen.getByText("Cancel"));
  fireEvent.click(screen.getByText("Lift Restriction"));
  expect(screen.getByLabelText("Private grounds")).toHaveProperty("value", "");
  expect(send).not.toHaveBeenCalled();
});
