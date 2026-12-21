// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import DraftReturn from "./DraftReturn";
import { parseDraftQuery } from "@/domain/listing/draft-location";

const draft = "abcdef0123456789abcdef01";
const open = [draft];
const link = () => screen.queryByRole("link", { name: "Return to Draft" });
afterEach(() => { cleanup(); localStorage.clear(); });

it("ignores unsafe and ambiguous destinations in the query and browser storage", () => {
  const { rerender } = render(<DraftReturn userId="seller" origin={parseDraftQuery({ draft: "//other.test" })} openDrafts={open} />);
  expect(link()).toBeNull();
  rerender(<DraftReturn userId="seller" origin={parseDraftQuery({ draft: [draft, draft] })} openDrafts={open} />);
  expect(link()).toBeNull();
  cleanup();
  localStorage.setItem("seller-registration:seller", `draft=${draft}&redirect=https://other.test`);
  render(<DraftReturn userId="seller" openDrafts={open} />);
  expect(link()).toBeNull();
});

it("keeps the seller’s return after email verification in another tab and clears it on return", () => {
  render(<DraftReturn userId="seller" origin={{ draftId: draft, mediaSkipped: true }} openDrafts={open} />);
  cleanup();
  render(<DraftReturn userId="other" openDrafts={open} />);
  expect(link()).toBeNull();
  cleanup();
  render(<DraftReturn userId="seller" openDrafts={open} />);
  expect(link()?.getAttribute("href")).toBe(`/submit-listing?draft=${draft}&mediaSkipped=1`);
  link()!.addEventListener("click", event => event.preventDefault());
  fireEvent.click(link()!);
  cleanup();
  render(<DraftReturn userId="seller" openDrafts={open} />);
  expect(link()).toBeNull();
});

it("forgets a Draft that was submitted or deleted after the seller left Profile another way", () => {
  render(<DraftReturn userId="seller" origin={{ draftId: draft, mediaSkipped: false }} openDrafts={open} />);
  cleanup();
  render(<DraftReturn userId="seller" openDrafts={[]} />);
  expect(link()).toBeNull();
  expect(localStorage.getItem("seller-registration:seller")).toBeNull();
});

it("offers no return to a Draft named in the query once it is no longer open", () => {
  render(<DraftReturn userId="seller" origin={{ draftId: draft, mediaSkipped: false }} openDrafts={[]} />);
  expect(link()).toBeNull();
  expect(localStorage.getItem("seller-registration:seller")).toBeNull();
});
