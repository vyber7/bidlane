"use client";

import { useEffect, useSyncExternalStore } from "react";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  return () => window.removeEventListener("storage", refresh);
}

// Verification can open Profile in a different tab without the original query.
// Remember only the Draft ID and Relisting warning, never a destination URL.
export default function DraftReturn({ userId, draft, mediaSkipped }: {
  userId: string;
  draft?: string | string[];
  mediaSkipped?: boolean;
}) {
  const key = "seller-registration:" + userId;
  const origin = typeof draft === "string" && /^[a-f0-9]{24}$/i.test(draft)
    ? draft + (mediaSkipped ? "&mediaSkipped=1" : "") : null;
  useEffect(() => {
    if (!origin) return;
    try { localStorage.setItem(key, origin); } catch { /* The query still works without storage. */ }
  }, [key, origin]);
  const saved = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(key); } catch { return null; }
  }, () => null);
  const target = draft === undefined ? saved : origin;
  if (!target || !/^[a-f0-9]{24}(?:&mediaSkipped=1)?$/i.test(target)) return null;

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
