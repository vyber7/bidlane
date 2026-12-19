import { isListingId } from "@/domain/schemas/common";

/**
 * Where the editor reopens a Draft: its ID, and whether a Relisting left out
 * media it could not verify, so the editor keeps warning about it.
 */
export type DraftLocation = { draftId: string; mediaSkipped: boolean };

type SearchParams = Record<string, string | string[] | undefined>;

/** The query naming a Draft location, as the editor's and Profile's URLs carry it. */
export function draftQuery({ draftId, mediaSkipped }: DraftLocation): string {
  const query = new URLSearchParams({ draft: draftId });
  if (mediaSkipped) query.set("mediaSkipped", "1");
  return query.toString();
}

/** The editor's path for a Draft location. */
export function draftEditorPath(location: DraftLocation): string {
  return `/submit-listing?${draftQuery(location)}`;
}

/**
 * Reads a Draft location from an untrusted query: a page's search params or a
 * saved query string. Undefined when the query names no Draft, null when it
 * names one invalidly. Anything else the query carries is ignored.
 */
export function parseDraftQuery(query: SearchParams | string): DraftLocation | null | undefined {
  let draft: string | string[] | undefined;
  let mediaSkipped: string | string[] | null | undefined;
  if (typeof query === "string") {
    const params = new URLSearchParams(query);
    draft = params.has("draft") ? params.getAll("draft") : undefined;
    mediaSkipped = params.get("mediaSkipped");
  } else {
    ({ draft, mediaSkipped } = query);
  }
  if (draft === undefined) return undefined;
  const draftId = Array.isArray(draft) ? (draft.length === 1 ? draft[0] : null) : draft;
  return isListingId(draftId) ? { draftId, mediaSkipped: mediaSkipped === "1" } : null;
}
