"use client";

import { useEffect, useSyncExternalStore } from "react";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  return () => window.removeEventListener("storage", refresh);
}

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

/**
 * Where a registration began, remembered for this account in this browser.
 * Email verification can open Profile in another tab without the original
 * query, so Profile still offers the way back. Store only a value `isValid`
 * accepts, such as an ID, never a destination URL; a saved value it rejects
 * is forgotten.
 *
 * `fromQuery` is the value Profile's query names, already checked: undefined
 * when the query names nothing, so the saved value applies, and null when it
 * names something invalid, so nothing is offered.
 */
export function useSavedReturn(key: string, fromQuery: string | null | undefined, isValid: (saved: string) => boolean) {
  const saved = useSyncExternalStore(subscribe, () => read(key), () => null);
  const savedValid = saved !== null && isValid(saved);
  useEffect(() => {
    try {
      if (fromQuery) localStorage.setItem(key, fromQuery);
      else if (saved !== null && !savedValid) localStorage.removeItem(key);
    } catch { /* The query still works without storage. */ }
  }, [key, fromQuery, saved, savedValid]);
  const target = fromQuery === undefined ? (savedValid ? saved : null) : fromQuery;
  return {
    target,
    /** Forgets the saved value once followed, unless another tab has replaced it. */
    clear() {
      try { if (localStorage.getItem(key) === target) localStorage.removeItem(key); } catch { /* Storage disabled. */ }
    },
  };
}
