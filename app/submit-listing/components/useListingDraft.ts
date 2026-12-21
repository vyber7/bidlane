"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DraftPayload, ListingDraftDTO } from "@/domain/schemas/listing-draft";
import { ClientWrite, type WriteState } from "@/app/hooks/client-write";

function newDraftId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const saveFailure = "Draft not saved. Your changes are still here. Try saving again before leaving.";
const submitFailure = "Unable to submit. Please try again.";
const submitConflict = "Reload this draft to see the latest saved version before editing again.";

export default function useListingDraft(payload: DraftPayload, initialDraft: ListingDraftDTO | undefined, paused: boolean) {
  const meta = useRef(initialDraft ? { id: initialDraft.id, revision: initialDraft.revision } : null);
  const creatingId = useRef<string | null>(null);
  const pending = useRef<Promise<unknown> | null>(null);
  // Draft saves and Submission each hold one write; an uncertain one is replayed with its key before anything newer is sent.
  // Built here, not with useClientWrite: the save queue drives these writes imperatively and reports through its own status.
  const [draftWrite] = useState(() => new ClientWrite<ListingDraftDTO>({ failureMessage: saveFailure }));
  const [submission] = useState(() => new ClientWrite<{ id: string }>({ failureMessage: submitFailure }));
  /** The serialized payload of the Draft save the write holds. */
  const attempted = useRef("");
  const submittedListingId = useRef<string | null>(null);
  const saved = useRef(initialDraft ? JSON.stringify(initialDraft.payload) : "");
  const blocked = useRef(false);
  const mounted = useRef(false);
  const [savedPayload, setSavedPayload] = useState(initialDraft ? JSON.stringify(initialDraft.payload) : JSON.stringify(payload));
  const [status, setStatus] = useState<"unsaved" | "saving" | "saved" | "error" | "conflict">(initialDraft ? "saved" : "unsaved");
  const [message, setMessage] = useState("");
  const [submissionUncertain, setSubmissionUncertain] = useState(false);
  const serialized = JSON.stringify(payload);
  const dirty = serialized !== savedPayload;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const enqueue = useCallback(<T,>(operation: () => Promise<T>): Promise<T> => {
    const work = (pending.current ?? Promise.resolve()).catch(() => undefined).then(operation);
    pending.current = work;
    const clear = () => { if (pending.current === work) pending.current = null; };
    void work.then(clear, clear);
    return work;
  }, []);

  /**
   * Reads a write that did not settle: a conflict blocks further writes until
   * the Draft is reloaded. Throws when the write is neither rejected nor uncertain.
   */
  const failure = useCallback((outcome: WriteState<unknown>, fallback: string) => {
    if (outcome.status !== "rejected" && outcome.status !== "uncertain") throw new Error(fallback);
    const conflict = outcome.status === "rejected" && outcome.conflict;
    if (conflict) blocked.current = true;
    return { conflict, message: outcome.message };
  }, []);

  /** Applies the outcome of a Draft save of `serialized`, and throws unless it was saved. */
  const settleSave = useCallback((outcome: WriteState<ListingDraftDTO>, serialized: string): ListingDraftDTO => {
    if (outcome.status === "settled") {
      const draft = outcome.result;
      meta.current = { id: draft.id, revision: draft.revision };
      saved.current = serialized;
      if (mounted.current) {
        setSavedPayload(serialized); setStatus("saved");
        // Native history keeps refresh/resume pointed at this draft without
        // remounting or replacing inputs typed during a save.
        const url = new URL(window.location.href);
        if (url.pathname === "/submit-listing" && !url.searchParams.has("draft")) {
          url.searchParams.set("draft", draft.id);
          window.history.replaceState(null, "", url);
        }
      }
      return draft;
    }
    const failed = failure(outcome, saveFailure);
    const { conflict } = failed;
    const message = outcome.status === "uncertain"
      ? "We couldn’t confirm the save. Your changes are still here. Retry with Save Draft before leaving."
      : failed.message;
    if (mounted.current) { setStatus(conflict ? "conflict" : "error"); setMessage(message); }
    throw new Error(message);
  }, [failure]);

  const saveSnapshot = useCallback(async (next: DraftPayload): Promise<ListingDraftDTO> => {
    if (blocked.current) throw new Error("Reload this draft before saving again.");
    // Settle an uncertain save with its original key before applying newer edits.
    if (draftWrite.state.status === "uncertain") {
      if (mounted.current) { setStatus("saving"); setMessage(""); }
      settleSave(await draftWrite.retry(), attempted.current);
    }
    const serialized = JSON.stringify(next);
    if (saved.current === serialized && meta.current) {
      if (mounted.current) { setStatus("saved"); setMessage(""); }
      return { ...meta.current, payload: next, updatedAt: "", publishedListingId: null };
    }
    if (mounted.current) { setStatus("saving"); setMessage(""); }
    attempted.current = serialized;
    creatingId.current ??= newDraftId();
    const outcome = await draftWrite.send(meta.current
      ? { method: "patch", url: `/api/listing-drafts/${meta.current.id}`, body: { payload: next, revision: meta.current.revision }, key: { field: "saveKey" } }
      : { method: "post", url: "/api/listing-drafts", body: { id: creatingId.current, payload: next }, key: { field: "saveKey" } });
    return settleSave(outcome, serialized);
  }, [draftWrite, settleSave]);

  const save = useCallback((next: DraftPayload) => enqueue(() => {
    if (submission.state.status === "uncertain" || submittedListingId.current) {
      throw new Error("Resolve Submission before saving more changes.");
    }
    return saveSnapshot(next);
  }), [enqueue, saveSnapshot, submission]);

  const submit = useCallback((next: DraftPayload) => enqueue(async () => {
    if (submittedListingId.current) return submittedListingId.current;
    if (blocked.current) throw new Error("Reload this draft before submitting again.");

    // On retry, replay the attempted revision before any newer snapshot can be saved.
    let outcome: WriteState<{ id: string }>;
    if (submission.state.status === "uncertain") {
      if (mounted.current) setMessage("");
      outcome = await submission.retry();
    } else {
      const { id, revision } = await saveSnapshot(next);
      if (mounted.current) setMessage("");
      outcome = await submission.send({ method: "post", url: "/api/new-listing", body: { draftId: id, revision }, key: null });
    }
    if (outcome.status === "settled") {
      submittedListingId.current = outcome.result.id;
      if (mounted.current) setSubmissionUncertain(false);
      return outcome.result.id;
    }
    const failed = failure(outcome, submitFailure);
    const { conflict } = failed;
    const message = conflict && failed.message === submitFailure ? submitConflict : failed.message;
    if (mounted.current) {
      if (conflict) setStatus("conflict");
      setMessage(message);
      setSubmissionUncertain(outcome.status === "uncertain");
    }
    throw new Error(message);
  }), [enqueue, failure, saveSnapshot, submission]);

  useEffect(() => {
    if (paused || submissionUncertain || blocked.current || submittedListingId.current) return;
    const next = JSON.parse(serialized) as DraftPayload;
    const hasContent = Object.values(next.details).some((value) => value.trim()) || next.images.length || next.vehicleRecords.length || next.photoChecklist.length;
    if ((!hasContent && !meta.current && !creatingId.current) || (serialized === saved.current && !pending.current && draftWrite.state.status !== "uncertain")) return;
    const timer = window.setTimeout(() => { void save(next).catch(() => undefined); }, 1500);
    return () => window.clearTimeout(timer);
  }, [serialized, save, paused, submissionUncertain, draftWrite]);

  useEffect(() => {
    if (!dirty && status !== "saving") return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, status]);

  const registrationRefused = submission.state.status === "rejected" && submission.state.reason === "registration-required";
  return { save, submit, submissionUncertain, registrationRefused, status, message, dirty, saving: status === "saving" };
}
