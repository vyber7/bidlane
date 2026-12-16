// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ patch: vi.fn() }));
vi.mock("@/app/hooks/api-client", async (importOriginal) => { const actual = await importOriginal<typeof import("@/app/hooks/api-client")>(); return { ...actual, api: { ...actual.api, patch: mocks.patch } }; });
import EmailNotificationSettings from "./EmailNotificationSettings";
import { ApiRequestError } from "@/app/hooks/api-client";
beforeEach(() => { vi.clearAllMocks(); mocks.patch.mockResolvedValue({ data: { outbidEmailsEnabled: false } }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
describe("email notification settings", () => {
  it("saves an opt-out and confirms only after the server accepts it", async () => {
    render(<EmailNotificationSettings initialEnabled={true} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Email me when I’m outbid" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save Email Preferences" })); });
    expect(mocks.patch).toHaveBeenCalledExactlyOnceWith("/api/account/notification-preferences", { outbidEmailsEnabled: false });
    expect(screen.getByRole("status").textContent).toBe("Email preferences saved.");
    expect(screen.getByRole("checkbox")).toHaveProperty("checked", false);
    expect(screen.getByRole("button", { name: "Save Email Preferences" })).toHaveProperty("disabled", true);
  });
  it("saves ending-soon emails separately", async () => {
    mocks.patch.mockResolvedValue({ data: { endingSoonEmailsEnabled: false } });
    render(<EmailNotificationSettings initialEnabled={true} preference="endingSoonEmailsEnabled" />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Email me when auctions are ending soon" }));
    await act(async () => { fireEvent.click(screen.getByRole("button")); });
    expect(mocks.patch).toHaveBeenCalledExactlyOnceWith("/api/account/notification-preferences", { endingSoonEmailsEnabled: false });
    expect(screen.getByRole("checkbox")).toHaveProperty("checked", false);
  });
  it("saves the listing review email opt-out separately", async () => {
    mocks.patch.mockResolvedValue({ data: { reviewEmailsEnabled: false } });
    render(<EmailNotificationSettings initialEnabled preference="reviewEmailsEnabled" />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Email me when my listing is reviewed" }));
    await act(async () => { fireEvent.click(screen.getByRole("button")); });
    expect(mocks.patch).toHaveBeenCalledExactlyOnceWith("/api/account/notification-preferences", { reviewEmailsEnabled: false });
    expect(screen.getByRole("checkbox")).toHaveProperty("checked", false);
  });
  it("saves the auction result opt-out separately", async () => {
    mocks.patch.mockResolvedValue({ data: { auctionResultEmailsEnabled: false } });
    render(<EmailNotificationSettings initialEnabled preference="auctionResultEmailsEnabled" />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Email me when my auction ends or I win an auction" }));
    await act(async () => { fireEvent.click(screen.getByRole("button")); });
    expect(mocks.patch).toHaveBeenCalledExactlyOnceWith("/api/account/notification-preferences", { auctionResultEmailsEnabled: false });
    expect(screen.getByRole("checkbox")).toHaveProperty("checked", false);
  });
  it("opts in to handoff emails independently", async () => {
    mocks.patch.mockResolvedValue({ data: { completionEmailsEnabled: true } });
    render(<EmailNotificationSettings initialEnabled={false} preference="completionEmailsEnabled" />);
    const checkbox = screen.getByRole("checkbox", { name: "Email me about handoff progress and reminders" });
    expect(checkbox).toHaveProperty("checked", false);
    fireEvent.click(checkbox);
    await act(async () => { fireEvent.click(screen.getByRole("button")); });
    expect(mocks.patch).toHaveBeenCalledExactlyOnceWith("/api/account/notification-preferences", { completionEmailsEnabled: true });
    expect(checkbox).toHaveProperty("checked", true);
  });
  it("retains an unsaved change for retry after failure", async () => {
    mocks.patch.mockRejectedValueOnce(new ApiRequestError("Request failed", { status: 400, data: { error: "Could not save" } }));
    render(<EmailNotificationSettings initialEnabled={true} />);
    fireEvent.click(screen.getByRole("checkbox"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save Email Preferences" })); });
    expect(screen.getByRole("alert").textContent).toBe("Could not save. Try saving again.");
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("button", { name: "Save Email Preferences" })).toHaveProperty("disabled", false);
  });

  it("warns once when both preferences have unsaved changes", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<>
      <a href="/account/profile">Profile</a>
      <EmailNotificationSettings initialEnabled />
      <EmailNotificationSettings initialEnabled preference="endingSoonEmailsEnabled" />
    </>);
    const [outbid, endingSoon] = screen.getAllByRole("checkbox");
    fireEvent.click(outbid);
    fireEvent.click(endingSoon);
    const link = screen.getByRole("link", { name: "Profile" });
    expect(fireEvent.click(link)).toBe(false);
    expect(confirm).toHaveBeenCalledOnce();
    fireEvent.click(outbid);
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    fireEvent.click(endingSoon);
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
  });
});
