"use client";

import { useEffect, useSyncExternalStore } from "react";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  return () => window.removeEventListener("storage", refresh);
}

const savedReturn = /^([a-f0-9]{24})(?:&mediaSkipped=1)?$/;

// Verification can open Profile in a different tab without the original query.
// Remember only the Draft ID and Relisting warning, never a destination URL.
// The seller may submit or delete the Draft without coming back here, so
// offer a return only to a Draft that is still open and forget any other.
export default function DraftReturn({ userId, draft, mediaSkipped, openDrafts }: {
  userId: string;
  draft?: string | string[];
  mediaSkipped?: boolean;
  /** The seller's open Draft IDs: neither submitted nor deleted. */
  openDrafts: string[];
}) {
  const key = "seller-registration:" + userId;
  const origin = typeof draft === "string" && openDrafts.includes(draft)
    ? draft + (mediaSkipped ? "&mediaSkipped=1" : "") : null;
  const saved = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(key); } catch { return null; }
  }, () => null);
  const savedId = saved && savedReturn.exec(saved)?.[1];
  const savedOpen = !!savedId && openDrafts.includes(savedId);
  useEffect(() => {
    try {
      if (origin) localStorage.setItem(key, origin);
      else if (saved && !savedOpen) localStorage.removeItem(key);
    } catch { /* The query still works without storage. */ }
  }, [key, origin, saved, savedOpen]);
  const target = draft === undefined ? (savedOpen ? saved : null) : origin;
  if (!target) return null;

  return (
    <div className="space-y-2 text-sm">
      <p>Your draft stays private until you return and submit it for review.</p>
      <a className="inline-block rounded-lg bg-amber-400 px-5 py-3 font-bold hover:bg-amber-300"
        href={`/submit-listing?draft=${target}`} onClick={() => {
          try { if (localStorage.getItem(key) === target) localStorage.removeItem(key); } catch { /* Storage disabled. */ }
        }}>Return to Draft</a>
    </div>
  );
}
