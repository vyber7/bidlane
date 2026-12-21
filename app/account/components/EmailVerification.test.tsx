// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AccountRegistration from "./AccountRegistration";
import { ApiRequestError } from "@/app/hooks/api-client";

const mocks = vi.hoisted(() => ({ post: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/app/hooks/api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/hooks/api-client")>();
  return { ...actual, api: { ...actual.api, post: mocks.post } };
});

const initial = {
  legalName: "", destination: "", verified: false, challenge: null, revision: null,
  accepted: { bidder: false, seller: false },
};
const contact = () => within(screen.getByRole("region", { name: "Private Contact Details" }));
const send = () => contact().getByRole("button", { name: "Send Verification Email" });
const registration = (emailVerified = false) =>
  <AccountRegistration userId="owner" emailVerified={emailVerified} initial={initial} />;

beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

describe("email verification in Private Contact Details", () => {
  it("saves a private name before email verification and resumes with the phone step", async () => {
    const { rerender } = render(registration());
    const labels = () => contact().getAllByRole("listitem").map(item => item.textContent);
    expect(labels()).toEqual(["1Provide legal name", "2Verify email", "3Verify phone"]);
    mocks.post.mockResolvedValueOnce({ data: { ...initial, legalName: "Alex Morgan", revision: "saved" } });
    fireEvent.change(contact().getByLabelText("Full legal name"), { target: { value: "Alex Morgan" } });
    await act(async () => { fireEvent.click(contact().getByRole("button", { name: "Save Name" })); });
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(labels()).toEqual(["Legal name provided", "2Verify email", "3Verify phone"]);
    expect(send()).toBeDefined();
    expect(contact().queryByLabelText("Mobile number")).toBeNull();
    rerender(registration(true));
    expect(contact().getByDisplayValue("Alex Morgan")).toBeDefined();
    expect(contact().getByLabelText("Mobile number")).toBeDefined();
    expect(contact().queryByRole("button", { name: "Send Code" })).toBeNull();
  });

  it("requests a verification email and explains the inbox-only badge", async () => {
    mocks.post.mockResolvedValueOnce({ data: { sent: true } });
    render(registration());
    await act(async () => { fireEvent.click(send()); });
    expect(mocks.post).toHaveBeenCalledWith("/api/account/verify-email");
    expect(contact().getByRole("status").textContent).toContain("Check your inbox");
    expect(contact().getByText(/email address stays private/)).toBeDefined();
    expect(contact().queryByLabelText("Mobile number")).toBeNull();
  });

  it("reports resend limits without claiming delivery", async () => {
    mocks.post.mockRejectedValueOnce(new ApiRequestError("Request failed", { status: 429, data: { error: "Please wait one minute" } }));
    render(registration());
    await act(async () => { fireEvent.click(send()); });
    expect(contact().getByRole("alert").textContent).toBe("Please wait one minute");
    expect(contact().getByRole("status").textContent).toBe("");
  });

  it("unlocks details and restores keyboard focus when the server reports an already verified email", async () => {
    mocks.post.mockResolvedValueOnce({ data: { verified: true } });
    render(registration());
    send().focus();
    await act(async () => { fireEvent.click(send()); });
    expect(screen.getByRole("status").textContent).toBe("Your email is already verified.");
    expect(document.activeElement).toBe(contact().getByRole("heading", { name: "Private Contact Details" }));
    expect(contact().getByText("Email verified")).toBeDefined();
    expect(contact().getByLabelText("Full legal name")).toBeDefined();
    expect(contact().getByLabelText("Mobile number")).toBeDefined();
  });

  it("checks for email confirmation on return only while pending, without sending another message", () => {
    const { rerender } = render(registration());
    fireEvent.focus(window);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    rerender(registration(true));
    fireEvent.focus(window);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(contact().queryByRole("button", { name: "Send Verification Email" })).toBeNull();
    expect(contact().getByLabelText("Full legal name")).toBeDefined();
  });

  it("distinguishes a self-reported name from verified contact methods", () => {
    render(<AccountRegistration userId="owner" emailVerified initial={{
      ...initial, legalName: "Private Name", destination: "••• 0123", verified: true, revision: "saved",
    }} />);
    expect(contact().getAllByRole("listitem").map(item => item.textContent)).toEqual([
      "Legal name provided", "Email verified", "Phone verified",
    ]);
    expect(contact().getByText(/self-reported/)).toBeDefined();
    expect(screen.getByRole("heading", { name: "Register to Bid" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Register to Sell" })).toBeDefined();
  });
});
