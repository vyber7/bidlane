"use client";

import { useSavedReturn } from "./useSavedReturn";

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
  const fromQuery = draft === undefined ? undefined
    : typeof draft === "string" && openDrafts.includes(draft) ? draft + (mediaSkipped ? "&mediaSkipped=1" : "") : null;
  const { target, clear } = useSavedReturn("seller-registration:" + userId, fromQuery, (saved) => {
    const [id, warning, ...rest] = saved.split("&");
    return openDrafts.includes(id) && (warning === undefined || warning === "mediaSkipped=1") && !rest.length;
  });
  if (!target) return null;

  return (
    <div className="space-y-2 text-sm">
      <p>Your draft stays private until you return and submit it for review.</p>
      <a className="inline-block rounded-lg bg-amber-400 px-5 py-3 font-bold hover:bg-amber-300"
        href={`/submit-listing?draft=${target}`} onClick={clear}>Return to Draft</a>
    </div>
  );
}
