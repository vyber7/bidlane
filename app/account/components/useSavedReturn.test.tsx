// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useSavedReturn } from "./useSavedReturn";

const key = "registration-return:seller";
const id = "abcdef0123456789abcdef01";
const valid = (saved: string) => saved === id;
afterEach(() => { cleanup(); localStorage.clear(); });

it("remembers the value Profile's query names for a later visit without it", () => {
  renderHook(() => useSavedReturn(key, id, valid));
  cleanup();
  const { result } = renderHook(() => useSavedReturn(key, undefined, valid));
  expect(result.current.target).toBe(id);
});

it("offers nothing when the query names something invalid, even with a saved value", () => {
  localStorage.setItem(key, id);
  const { result } = renderHook(() => useSavedReturn(key, null, valid));
  expect(result.current.target).toBeNull();
  expect(localStorage.getItem(key)).toBe(id);
});

it("forgets a saved value the caller no longer accepts", () => {
  localStorage.setItem(key, "https://other.test");
  const { result } = renderHook(() => useSavedReturn(key, undefined, valid));
  expect(result.current.target).toBeNull();
  expect(localStorage.getItem(key)).toBeNull();
});

it("clears the saved value only when it is still the one offered", () => {
  localStorage.setItem(key, id);
  const { result } = renderHook(() => useSavedReturn(key, undefined, valid));
  localStorage.setItem(key, "fedcba9876543210fedcba98");
  act(() => result.current.clear());
  expect(localStorage.getItem(key)).toBe("fedcba9876543210fedcba98");
  localStorage.setItem(key, id);
  act(() => result.current.clear());
  expect(localStorage.getItem(key)).toBeNull();
});
