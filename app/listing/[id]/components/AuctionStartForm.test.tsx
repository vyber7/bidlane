// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createFormControl } from "react-hook-form";
import { bidAmountConversion } from "./bid-input";

const mocks = vi.hoisted(() => ({ post: vi.fn(), remove: vi.fn(), refresh: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("react-hot-toast", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/app/hooks/api-client", async (importOriginal) => ({ ...await importOriginal<typeof import("@/app/hooks/api-client")>(), api: { post: mocks.post, delete: mocks.remove } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import AuctionStartForm from "./AuctionStartForm";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.post.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

it("schedules in local time and rejects a window that ends before it opens", async () => {
  render(<AuctionStartForm listingId="listing-1" />);
  fireEvent.click(screen.getByLabelText("Schedule for Later"));
  const start = "2034-05-01T18:00", end = "2034-05-08T18:00";
  fireEvent.change(screen.getByLabelText("Starting Bid"), { target: { value: "0" } });
  fireEvent.change(screen.getByLabelText("Bid Increment"), { target: { value: "5" } });
  fireEvent.change(screen.getByLabelText("Start Time"), { target: { value: start } });
  fireEvent.change(screen.getByLabelText("End Time"), { target: { value: start } });
  const submit = screen.getByRole("button", { name: "Schedule Auction" });
  await act(async () => fireEvent.click(submit));
  expect(mocks.post).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toMatch(/after the start/);
  fireEvent.change(screen.getByLabelText("End Time"), { target: { value: end } });
  await act(async () => fireEvent.click(submit));
  expect(mocks.post).toHaveBeenCalledWith("/api/auction-start", {
    listingId: "listing-1", startingBid: 0, bidIncrement: 5,
    startTime: new Date(start).toISOString(), endTime: new Date(end).toISOString(),
  });
});

it("prefills a scheduled auction and cancels only that schedule after confirmation", async () => {
  const schedule = { scheduleId: "original", auctionStartsAt: new Date("2034-05-01T18:00"),
    auctionEndsAt: new Date("2034-05-08T18:00"), startingBid: 0, bidIncrement: 500 };
  mocks.remove.mockResolvedValue({ data: {} });
  render(<AuctionStartForm listingId="listing-1" schedule={schedule} />);
  expect(screen.getByLabelText<HTMLInputElement>("Start Time").value).toBe("2034-05-01T18:00");
  expect(screen.getByLabelText<HTMLInputElement>("Starting Bid").value).toBe("0");
  fireEvent.click(screen.getByRole("button", { name: "Cancel Schedule" }));
  expect(mocks.remove).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Confirm Cancellation" })));
  expect(mocks.remove).toHaveBeenCalledWith("/api/auction-start", { listingId: "listing-1", scheduleId: "original" });
  expect(mocks.refresh).toHaveBeenCalled();
});

it("submits numeric bid settings and converts local closing time to an ISO timestamp", async () => {
  const endTime = "2026-10-16T12:30";
  render(<AuctionStartForm listingId="listing-1" />);
  const input = screen.getByLabelText("End Time");
  expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent)
    .toContain(Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll("_", " "));
  fireEvent.change(input, { target: { value: endTime } });
  fireEvent.change(screen.getByLabelText("Starting Bid"), { target: { value: "0" } });
  fireEvent.change(screen.getByLabelText("Bid Increment"), { target: { value: "25" } });
  await act(async () => { fireEvent.submit(screen.getByRole("button", { name: "Start an Auction" }).closest("form")!); });

  expect(mocks.post).toHaveBeenCalledWith("/api/auction-start", {
    listingId: "listing-1", endTime: new Date(endTime).toISOString(), startingBid: 0, bidIncrement: 25,
  });
});

it("replaces native number conversion when an existing amount field is re-registered", async () => {
  const form = createFormControl({ defaultValues: { startingBid: 500 } });
  form.register("startingBid", { valueAsNumber: true });
  const field = form.register("startingBid", bidAmountConversion);
  const input = document.createElement("input");
  input.name = field.name;
  field.ref(input);
  expect(input.value).toBe("500");

  input.value = "1,000";
  await field.onChange({ target: input, type: "change" });
  const submit = vi.fn();
  await form.handleSubmit(submit)();
  expect(submit.mock.calls[0][0]).toEqual({ startingBid: 1000 });
});

it("accepts a $1,000 starting bid after leaving the field", async () => {
  render(<AuctionStartForm listingId="listing-1" />);
  const startingBid = screen.getByLabelText<HTMLInputElement>("Starting Bid");
  const increment = screen.getByLabelText<HTMLInputElement>("Bid Increment");
  startingBid.focus();
  for (const digit of "1000") {
    fireEvent.input(startingBid, { target: { value: startingBid.value + digit }, inputType: "insertText", data: digit });
  }
  increment.focus();
  fireEvent.change(increment, { target: { value: "500" } });
  increment.blur();
  fireEvent.change(screen.getByLabelText("End Time"), { target: { value: "2026-12-22T13:30" } });
  expect(startingBid.value).toBe("1,000");
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Start an Auction" })); });
  expect(screen.queryByRole("alert")?.textContent).toBeUndefined();
  expect(mocks.post).toHaveBeenCalledWith("/api/auction-start", expect.objectContaining({
    startingBid: 1000, bidIncrement: 500,
  }));
});

it("shows example bid amounts without prefilling either input", () => {
  render(<AuctionStartForm listingId="listing-1" />);
  const startingBid = screen.getByLabelText<HTMLInputElement>("Starting Bid");
  const increment = screen.getByLabelText<HTMLInputElement>("Bid Increment");
  expect(startingBid.placeholder).toBe("1,000");
  expect(increment.placeholder).toBe("500");
  expect(startingBid.value).toBe("");
  expect(increment.value).toBe("");
});

it("groups both amounts while typing and submits whole dollars without commas", async () => {
  render(<AuctionStartForm listingId="listing-1" />);
  const startingBid = screen.getByLabelText<HTMLInputElement>("Starting Bid");
  const increment = screen.getByLabelText<HTMLInputElement>("Bid Increment");
  for (const digit of "1234567") {
    fireEvent.input(startingBid, { target: { value: startingBid.value + digit }, inputType: "insertText", data: digit });
  }
  fireEvent.change(increment, { target: { value: "2500" } });
  expect(startingBid.value).toBe("1,234,567");
  expect(increment.value).toBe("2,500");

  fireEvent.change(screen.getByLabelText("End Time"), { target: { value: "2026-10-16T12:30" } });
  await act(async () => { fireEvent.submit(screen.getByRole("form", { name: "Auction Settings" })); });
  expect(mocks.post).toHaveBeenCalledWith("/api/auction-start", expect.objectContaining({
    startingBid: 1234567, bidIncrement: 2500,
  }));
});

it("rejects a pasted amount with misplaced commas", async () => {
  render(<AuctionStartForm listingId="listing-1" />);
  fireEvent.change(screen.getByLabelText("Starting Bid"), { target: { value: "10,000" } });
  fireEvent.change(screen.getByLabelText("Bid Increment"), { target: { value: "2,50" } });
  fireEvent.change(screen.getByLabelText("End Time"), { target: { value: "2026-10-16T12:30" } });
  await act(async () => { fireEvent.submit(screen.getByRole("form", { name: "Auction Settings" })); });
  expect(screen.getByLabelText("Bid Increment").getAttribute("aria-invalid")).toBe("true");
  expect(mocks.post).not.toHaveBeenCalled();
});

it("does not submit an empty end time as a Date object", async () => {
  render(<AuctionStartForm listingId="listing-1" />);
  fireEvent.change(screen.getByLabelText("Starting Bid"), { target: { value: "0" } });
  fireEvent.change(screen.getByLabelText("Bid Increment"), { target: { value: "25" } });
  await act(async () => { fireEvent.submit(screen.getByRole("form", { name: "Auction Settings" })); });
  expect(screen.getByRole("alert").textContent).toBe("Choose a closing date and time.");
  expect(mocks.post).not.toHaveBeenCalled();
});

it("explains the minimum beside an invalid bid increment", async () => {
  render(<AuctionStartForm listingId="listing-1" />);
  fireEvent.change(screen.getByLabelText("Starting Bid"), { target: { value: "1000" } });
  const increment = screen.getByLabelText<HTMLInputElement>("Bid Increment");
  fireEvent.change(increment, { target: { value: "0" } });
  fireEvent.change(screen.getByLabelText("End Time"), { target: { value: "2026-10-16T12:30" } });
  await act(async () => { fireEvent.submit(screen.getByRole("form", { name: "Auction Settings" })); });

  const error = screen.getByRole("alert");
  expect(error.textContent).toContain("$1 or more");
  expect(increment.getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
  expect(increment.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(increment);
  expect(mocks.post).not.toHaveBeenCalled();
});

it("confirms that the Auction started", async () => {
  render(<AuctionStartForm listingId="listing-1" />);
  fireEvent.change(screen.getByLabelText("End Time"), { target: { value: "2026-10-16T12:30" } });
  fireEvent.change(screen.getByLabelText("Starting Bid"), { target: { value: "1000" } });
  fireEvent.change(screen.getByLabelText("Bid Increment"), { target: { value: "25" } });
  await act(async () => { fireEvent.submit(screen.getByRole("button", { name: "Start an Auction" }).closest("form")!); });

  expect(mocks.success).toHaveBeenCalledWith("Auction started. Bidding is now open.");
  expect(mocks.error).not.toHaveBeenCalled();
});
