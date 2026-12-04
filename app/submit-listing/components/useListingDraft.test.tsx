// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn() }));
vi.mock("@/app/hooks/api-client", async (importOriginal) => { const actual = await importOriginal<typeof import("@/app/hooks/api-client")>(); return { ...actual, api: { ...actual.api, post: mocks.post, patch: mocks.patch } }; });
import useListingDraft from "./useListingDraft";
import { emptyDraftPayload, type DraftPayload, type ListingDraftDTO } from "@/domain/schemas/listing-draft";
import { ApiRequestError } from "@/app/hooks/api-client";
const id = "abcdef0123456789abcdef01";
const payload = (make: string): DraftPayload => ({ ...emptyDraftPayload, details: { ...emptyDraftPayload.details, make } });
const dto = (payload: DraftPayload, revision = 1): ListingDraftDTO => ({ id, revision, payload, updatedAt: new Date().toISOString(), publishedListingId: null });
async function tick() { await act(async () => { vi.advanceTimersByTime(1500); }); }
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); window.history.replaceState(null, "", "/submit-listing");
  mocks.post.mockImplementation(async (_url, body) => ({ data: { ...dto(body.payload), id: body.id } }));
  mocks.patch.mockImplementation(async (_url, body) => ({ data: dto(body.payload, body.revision + 1) }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
describe("listing draft autosave", () => {
  it("does not create empty drafts, then saves partial inputs and a resumable URL after a debounce", async () => {
    const { result, rerender } = renderHook(({ data }) => useListingDraft(data, undefined, false), { initialProps: { data: emptyDraftPayload } });
    await tick(); expect(mocks.post).not.toHaveBeenCalled();
    rerender({ data: payload("Porsche") }); await tick();
    expect(mocks.post).toHaveBeenCalledTimes(1);
    const body = mocks.post.mock.calls[0][1]; expect(body.payload.details.make).toBe("Porsche"); expect(body.id).toMatch(/^[a-f0-9]{24}$/);
    expect(window.location.search).toBe(`?draft=${body.id}`); expect(result.current.status).toBe("saved"); expect(result.current.dirty).toBe(false);
  });
  it("keeps newer edits while an older save is in flight and sends them at the next revision", async () => {
    let resolve!: (value: unknown) => void;
    mocks.post.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const { result, rerender } = renderHook(({ data }) => useListingDraft(data, undefined, false), { initialProps: { data: payload("First") } });
    await tick(); rerender({ data: payload("Latest") }); await tick();
    expect(mocks.post).toHaveBeenCalledTimes(1); expect(mocks.patch).not.toHaveBeenCalled();
    await act(async () => { resolve({ data: dto(payload("First")) }); });
    expect(mocks.patch).toHaveBeenCalledWith(`/api/listing-drafts/${id}`, expect.objectContaining({ revision: 1, payload: payload("Latest") }));
    expect(result.current.status).toBe("saved"); expect(result.current.dirty).toBe(false);
  });
  it("recovers a lost create response with the same ID and key before saving further edits", async () => {
    mocks.post.mockRejectedValueOnce(new Error("timeout"));
    const { result, rerender } = renderHook(({ data }) => useListingDraft(data, undefined, false), { initialProps: { data: payload("First") } });
    await tick(); expect(result.current.status).toBe("error");
    rerender({ data: payload("Newer") }); await tick();
    expect(mocks.post.mock.calls[0][1]).toEqual(mocks.post.mock.calls[1][1]);
    expect(mocks.patch.mock.calls[0][1].payload).toEqual(payload("Newer")); expect(result.current.status).toBe("saved");
  });
  it("replays a rate-limited autosave with the same save key before saving newer edits", async () => {
    const saved = dto(payload("Original"));
    mocks.patch.mockRejectedValueOnce(new ApiRequestError("Request failed", { status: 429, data: { error: "Too many requests" } }));
    const { result, rerender } = renderHook(({ data }) => useListingDraft(data, saved, false), { initialProps: { data: payload("Limited") } });
    await tick();
    expect(result.current.status).toBe("error");

    rerender({ data: payload("Newer") }); await tick();
    const [limited, replay, newer] = mocks.patch.mock.calls.map(([, body]) => body);
    expect(replay).toEqual(limited);
    expect(newer).toMatchObject({ revision: 2, payload: payload("Newer") });
    expect(newer.saveKey).not.toBe(limited.saveKey);
    expect(result.current.status).toBe("saved");
  });
  it("persists clearing all fields in an existing draft", async () => {
    const saved = dto(payload("Porsche"));
    const { rerender } = renderHook(({ data }) => useListingDraft(data, saved, false), { initialProps: { data: saved.payload } });
    rerender({ data: emptyDraftPayload }); await tick();
    expect(mocks.patch.mock.calls[0][1].payload).toEqual(emptyDraftPayload);
  });
  it("saves corrected input after a definitive validation refusal", async () => {
    const saved = dto(payload("Original"));
    mocks.patch.mockRejectedValueOnce(new ApiRequestError("Request failed", { status: 400, data: "" }));
    const { result, rerender } = renderHook(({ data }) => useListingDraft(data, saved, false), {
      initialProps: { data: payload("Rejected") },
    });
    await tick();
    expect(result.current.status).toBe("error");

    rerender({ data: payload("Corrected") });
    await tick();
    expect(mocks.patch).toHaveBeenCalledTimes(2);
    expect(mocks.patch).toHaveBeenLastCalledWith(`/api/listing-drafts/${id}`, expect.objectContaining({
      revision: 1, payload: payload("Corrected"),
    }));
    expect(result.current.status).toBe("saved");
  });
  it("keeps the attempted revision if an uncertain Submission retry is unauthenticated", async () => {
    const saved = dto(payload("Reviewed"));
    mocks.post
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockRejectedValueOnce(new ApiRequestError("Request failed", { status: 401, data: "" }))
      .mockResolvedValueOnce({ data: { id: "listing" } });
    const { result, rerender } = renderHook(({ data }) => useListingDraft(data, saved, false), {
      initialProps: { data: saved.payload },
    });
    await act(async () => { await expect(result.current.submit(saved.payload)).rejects.toThrow("Unable to submit"); });
    await act(async () => { await expect(result.current.submit(saved.payload)).rejects.toThrow("Unable to submit"); });
    expect(result.current.submissionUncertain).toBe(true);

    const newer = payload("Newer");
    rerender({ data: newer });
    await tick();
    expect(mocks.patch).not.toHaveBeenCalled();
    await act(async () => { await expect(result.current.submit(newer)).resolves.toBe("listing"); });
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.post.mock.calls).toEqual(Array.from({ length: 3 }, () => [
      "/api/new-listing", { draftId: id, revision: 1 },
    ]));
  });
  it("replays a rate-limited Submission for the same Draft revision, so one Draft never makes two Listings", async () => {
    const saved = dto(payload("Reviewed"));
    mocks.post
      .mockRejectedValueOnce(new ApiRequestError("Request failed", { status: 429, data: { error: "Too many requests" } }))
      .mockResolvedValueOnce({ data: { id: "listing" } });
    const { result } = renderHook(() => useListingDraft(saved.payload, saved, false));
    await act(async () => { await expect(result.current.submit(saved.payload)).rejects.toThrow("Too many requests"); });
    expect(result.current.submissionUncertain).toBe(true);

    await act(async () => { await expect(result.current.submit(payload("Newer"))).resolves.toBe("listing"); });
    expect(mocks.patch).not.toHaveBeenCalled();
    expect(mocks.post.mock.calls).toEqual([
      ["/api/new-listing", { draftId: id, revision: 1 }],
      ["/api/new-listing", { draftId: id, revision: 1 }],
    ]);
  });
  it("stops on a revision conflict and leaves unsaved inputs untouched", async () => {
    const saved = dto(payload("Porsche"));
    mocks.patch.mockRejectedValueOnce(new ApiRequestError("Request failed", { status: 409, data: { error: "Changed in another tab" } }));
    const { result, rerender } = renderHook(({ data }) => useListingDraft(data, saved, false), { initialProps: { data: saved.payload } });
    rerender({ data: payload("Edited") }); await tick();
    expect(result.current.status).toBe("conflict"); expect(result.current.dirty).toBe(true);
    rerender({ data: payload("More edits") }); await tick(); expect(mocks.patch).toHaveBeenCalledTimes(1);
    await act(async () => { await expect(result.current.save(payload("More edits"))).rejects.toThrow("Reload"); });
    expect(mocks.patch).toHaveBeenCalledTimes(1);
  });
  it("waits for an in-flight autosave and replays its key after a lost response before submitting the latest snapshot", async () => {
    const saved = dto(payload("Old"));
    const autosave = Promise.withResolvers<unknown>();
    mocks.patch.mockReturnValueOnce(autosave.promise);
    mocks.post.mockResolvedValueOnce({ data: { id: "listing" } });
    const { result } = renderHook(() => useListingDraft(payload("Autosaved"), saved, false));
    await tick();

    let submission!: Promise<string>;
    await act(async () => { submission = result.current.submit(payload("Reviewed")); });
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.patch).toHaveBeenCalledTimes(1);

    await act(async () => {
      autosave.reject(new Error("Connection lost after the autosave committed"));
      await expect(submission).resolves.toBe("listing");
    });
    expect(mocks.patch.mock.calls[1]).toEqual(mocks.patch.mock.calls[0]);
    expect(mocks.patch).toHaveBeenLastCalledWith(`/api/listing-drafts/${id}`, expect.objectContaining({
      revision: 2, payload: payload("Reviewed"),
    }));
    expect(mocks.post).toHaveBeenCalledWith("/api/new-listing", { draftId: id, revision: 3 });
  });
});
