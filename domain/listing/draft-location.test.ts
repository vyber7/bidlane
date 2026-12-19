import { describe, expect, it } from "vitest";
import { draftEditorPath, draftQuery, parseDraftQuery } from "./draft-location";

const draftId = "abcdef0123456789abcdef01";

describe("a Draft location in a URL", () => {
  it("names the Draft and adds the media warning only when a Relisting skipped media", () => {
    expect(draftQuery({ draftId, mediaSkipped: false })).toBe(`draft=${draftId}`);
    expect(draftEditorPath({ draftId, mediaSkipped: true })).toBe(`/submit-listing?draft=${draftId}&mediaSkipped=1`);
  });

  it("reads back what it writes, from search params or a saved query", () => {
    expect(parseDraftQuery({ draft: draftId, mediaSkipped: "1" })).toEqual({ draftId, mediaSkipped: true });
    expect(parseDraftQuery(draftQuery({ draftId, mediaSkipped: false }))).toEqual({ draftId, mediaSkipped: false });
  });

  it("tells a query that names no Draft from one that names it invalidly", () => {
    expect(parseDraftQuery({})).toBeUndefined();
    expect(parseDraftQuery("")).toBeUndefined();
    expect(parseDraftQuery({ draft: "//other.test" })).toBeNull();
    expect(parseDraftQuery({ draft: [draftId, draftId] })).toBeNull();
    expect(parseDraftQuery(`draft=${draftId}&draft=${draftId}`)).toBeNull();
  });

  it("ignores anything else a query carries", () => {
    expect(parseDraftQuery(`draft=${draftId}&redirect=https://other.test`)).toEqual({ draftId, mediaSkipped: false });
    expect(parseDraftQuery({ draft: draftId, mediaSkipped: "yes" })).toEqual({ draftId, mediaSkipped: false });
  });
});
