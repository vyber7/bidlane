// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import DraftReturn from "./DraftReturn";

const draft = "abcdef0123456789abcdef01";
const link = () => screen.queryByRole("link", { name: "Return to Draft" });
afterEach(() => { cleanup(); localStorage.clear(); });

it("ignores unsafe and ambiguous destinations in the query and browser storage", () => {
  const { rerender } = render(<DraftReturn userId="seller" draft="//other.test" />);
  expect(link()).toBeNull();
  rerender(<DraftReturn userId="seller" draft={[draft, draft]} />);
  expect(link()).toBeNull();
  cleanup();
  localStorage.setItem("seller-registration:seller", draft + "&redirect=https://other.test");
  render(<DraftReturn userId="seller" />);
  expect(link()).toBeNull();
});

it("keeps the seller’s return after email verification in another tab and clears it on return", () => {
  render(<DraftReturn userId="seller" draft={draft} mediaSkipped />);
  cleanup();
  render(<DraftReturn userId="other" />);
  expect(link()).toBeNull();
  cleanup();
  render(<DraftReturn userId="seller" />);
  expect(link()?.getAttribute("href")).toBe(`/submit-listing?draft=${draft}&mediaSkipped=1`);
  link()!.addEventListener("click", event => event.preventDefault());
  fireEvent.click(link()!);
  cleanup();
  render(<DraftReturn userId="seller" />);
  expect(link()).toBeNull();
});
