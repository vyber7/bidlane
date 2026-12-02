"use client";
import axios from "axios";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DraftPayload, ListingDraftDTO } from "@/domain/schemas/listing-draft";
import { getApiErrorMessage } from "@/server/platform/api-error";

function newDraftId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

type SubmissionAttempt = { draftId: string; revision: number };

function isUncertainWrite(status: number | undefined) {
  return status === undefined || status === 408 || status >= 500;
}

export default function useListingDraft(payload: DraftPayload, initialDraft: ListingDraftDTO | undefined, paused: boolean) {
  const meta = useRef(initialDraft ? { id: initialDraft.id, revision: initialDraft.revision } : null);
  const creatingId = useRef<string | null>(null);
  const pending = useRef<Promise<unknown> | null>(null);
  const submissionAttempt = useRef<SubmissionAttempt | null>(null);
  const submittedListingId = useRef<string | null>(null);
  const retry = useRef<{ serialized: string; saveKey: string } | null>(null);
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

  const persist = useCallback(async (snapshot: DraftPayload): Promise<ListingDraftDTO> => {
    const serialized = JSON.stringify(snapshot);
    if (saved.current === serialized && meta.current) {
      if (mounted.current) { setStatus("saved"); setMessage(""); }
      return { ...meta.current, payload: snapshot, updatedAt: "", publishedListingId: null };
    }
    const previous = retry.current?.serialized === serialized ? retry.current : null;
    const saveKey = previous?.saveKey ?? crypto.randomUUID();
    if (mounted.current) { setStatus("saving"); setMessage(""); }
    try {
      let draft: ListingDraftDTO;
      if (meta.current) {
        draft = (await axios.patch<ListingDraftDTO>(`/api/listing-drafts/${meta.current.id}`, { payload: snapshot, revision: meta.current.revision, saveKey })).data;
      } else {
        creatingId.current ??= newDraftId();
        draft = (await axios.post<ListingDraftDTO>("/api/listing-drafts", { id: creatingId.current, payload: snapshot, saveKey })).data;
      }
      meta.current = { id: draft.id, revision: draft.revision };
      saved.current = serialized; retry.current = null;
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
    } catch (error) {
      const code = axios.isAxiosError(error) ? error.response?.status : undefined;
      const conflict = code === 409;
      retry.current = isUncertainWrite(code) || (previous && code === 401)
        ? { serialized, saveKey }
        : null;
      if (conflict) blocked.current = true;
      if (mounted.current) {
        setStatus(conflict ? "conflict" : "error");
        setMessage(getApiErrorMessage(error, "Draft not saved. Your changes are still here. Try saving again before leaving."));
      }
      throw error;
    }
  }, []);

  const saveSnapshot = useCallback(async (next: DraftPayload) => {
    if (blocked.current) throw new Error("Reload this draft before saving again.");
    // Resolve the previous write with its original key before applying newer edits.
    if (retry.current && retry.current.serialized !== JSON.stringify(next)) {
      await persist(JSON.parse(retry.current.serialized) as DraftPayload);
    }
    return persist(next);
  }, [persist]);

  const save = useCallback((next: DraftPayload) => enqueue(() => {
    if (submissionAttempt.current || submittedListingId.current) {
      throw new Error("Resolve Submission before saving more changes.");
    }
    return saveSnapshot(next);
  }), [enqueue, saveSnapshot]);

  const submit = useCallback((next: DraftPayload) => enqueue(async () => {
    if (submittedListingId.current) return submittedListingId.current;
    if (blocked.current) throw new Error("Reload this draft before submitting again.");

    // On retry, replay the attempted revision before any newer snapshot can be saved.
    const replaying = submissionAttempt.current !== null;
    if (!submissionAttempt.current) {
      const { id, revision } = await saveSnapshot(next);
      submissionAttempt.current = { draftId: id, revision };
    }
    if (mounted.current) setMessage("");
    try {
      const { data } = await axios.post<{ id: string }>("/api/new-listing", submissionAttempt.current);
      submittedListingId.current = data.id;
      submissionAttempt.current = null;
      if (mounted.current) setSubmissionUncertain(false);
      return data.id;
    } catch (error) {
      const code = axios.isAxiosError(error) ? error.response?.status : undefined;
      // An authentication refusal happens before reading the Draft and cannot
      // resolve the outcome of an earlier attempt.
      const uncertain = isUncertainWrite(code) || (replaying && code === 401);
      if (!uncertain) submissionAttempt.current = null;
      if (code === 409) {
        blocked.current = true;
        if (mounted.current) setStatus("conflict");
      }
      if (mounted.current) {
        setMessage(getApiErrorMessage(error, code === 409
          ? "Reload this draft to see the latest saved version before editing again."
          : "Unable to submit. Please try again."));
        setSubmissionUncertain(uncertain);
      }
      throw error;
    }
  }), [enqueue, saveSnapshot]);

  useEffect(() => {
    if (paused || submissionUncertain || blocked.current || submittedListingId.current) return;
    const next = JSON.parse(serialized) as DraftPayload;
    const hasContent = Object.values(next.details).some((value) => value.trim()) || next.images.length || next.vehicleRecords.length || next.photoChecklist.length;
    if ((!hasContent && !meta.current && !creatingId.current) || (serialized === saved.current && !pending.current && !retry.current)) return;
    const timer = window.setTimeout(() => { void save(next).catch(() => undefined); }, 1500);
    return () => window.clearTimeout(timer);
  }, [serialized, save, paused, submissionUncertain]);

  useEffect(() => {
    if (!dirty && status !== "saving") return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, status]);

  return { save, submit, submissionUncertain, status, message, dirty, saving: status === "saving" };
}
