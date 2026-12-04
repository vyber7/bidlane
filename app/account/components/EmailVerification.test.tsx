// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("@/app/hooks/api-client", async (importOriginal) => { const actual = await importOriginal<typeof import("@/app/hooks/api-client")>(); return { ...actual, api: { ...actual.api, post: mocks.post } }; });
import EmailVerification from "./EmailVerification";
import { ApiRequestError } from "@/app/hooks/api-client";
beforeEach(() => { vi.clearAllMocks(); }); afterEach(cleanup);
describe("profile email verification", () => {
  it("requests a verification email and explains the inbox-only badge", async () => {
    mocks.post.mockResolvedValueOnce({ data: { sent: true } }); render(<EmailVerification verified={false} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send Verification Email" })); });
    expect(mocks.post).toHaveBeenCalledWith("/api/account/verify-email");
    expect(screen.getByRole("status").textContent).toContain("Check your inbox");
    expect(screen.getByText(/email address stays private/)).toBeDefined();
  });
  it("reports resend limits without claiming delivery", async () => {
    mocks.post.mockRejectedValueOnce(new ApiRequestError("Request failed", { status: 400, data: { error: "Please wait one minute" } }));
    render(<EmailVerification verified={false} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send Verification Email" })); });
    expect(screen.getByRole("alert").textContent).toBe("Please wait one minute"); expect(screen.getByRole("status").textContent).toBe("");
  });
  it("handles verification completed in another tab without claiming another email was sent", async () => {
    mocks.post.mockResolvedValueOnce({ data: { verified: true } }); render(<EmailVerification verified={false} />);
    const send = screen.getByRole("button", { name: "Send Verification Email" });
    send.focus();
    await act(async () => { fireEvent.click(send); });
    expect(screen.getByRole("status").textContent).toBe("Your email is already verified.");
    expect(screen.queryByRole("button")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Email Verified" }));
  });
  it("shows a verified account without offering another email", () => {
    render(<EmailVerification verified />); expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/does not verify your identity/)).toBeDefined();
  });
});
