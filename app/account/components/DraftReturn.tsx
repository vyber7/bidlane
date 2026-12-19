"use client";

import { draftEditorPath, draftQuery, parseDraftQuery, type DraftLocation } from "@/domain/listing/draft-location";
import { useSavedReturn } from "./useSavedReturn";

// Remember only a Draft location in its canonical query form, never a
// destination URL. The seller may submit or delete the Draft without coming
// back here, so offer a return only to a Draft that is still open and forget
// any other.
export default function DraftReturn({ userId, origin, openDrafts }: {
  userId: string;
  /** The Draft Profile's query names: undefined when it names none, null when it names one invalidly. */
  origin?: DraftLocation | null;
  /** The seller's open Draft IDs: neither submitted nor deleted. */
  openDrafts: string[];
}) {
  const fromQuery = origin === undefined ? undefined : origin && openDrafts.includes(origin.draftId) ? draftQuery(origin) : null;
  const { target, clear } = useSavedReturn("seller-registration:" + userId, fromQuery, (saved) => {
    const location = parseDraftQuery(saved);
    return !!location && openDrafts.includes(location.draftId) && draftQuery(location) === saved;
  });
  const location = target ? parseDraftQuery(target) : null;
  if (!location) return null;

  return (
    <div className="space-y-2 text-sm">
      <p>Your draft stays private until you return and submit it for review.</p>
      <a className="inline-block rounded-lg bg-amber-400 px-5 py-3 font-bold hover:bg-amber-300"
        href={draftEditorPath(location)} onClick={clear}>Return to Draft</a>
    </div>
  );
}
