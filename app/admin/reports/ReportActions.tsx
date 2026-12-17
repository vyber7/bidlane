"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getApiErrorMessage } from "@/app/hooks/api-client";
import useUnsavedChangesWarning from "@/app/hooks/useUnsavedChangesWarning";
import { failureCategories, isFailureCategory } from "@/domain/listing/handoff-failure";
import { reportTextLimit } from "@/domain/listing/problem-report";
import type { ReportAction } from "@/domain/schemas/problem-report";

const button = "rounded-lg border border-slate-300 px-4 py-2 font-bold hover:bg-slate-50 disabled:opacity-60";
const primary = "rounded-lg bg-slate-950 px-4 py-2 font-bold text-white hover:bg-slate-800 disabled:opacity-60";
const field = "mt-2 block w-full rounded-lg border-slate-300 text-sm font-normal focus:border-amber-600 focus:ring-amber-600";

type Mode = "note" | "resolve" | "declare";
type Props = { id: string; revision: number; vehicle: string; canDeclare: boolean };

export default function ReportActions({ id, revision, vehicle, canDeclare }: Props) {
  const router = useRouter();
  const busy = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [requested, setRequested] = useState<Mode | null>(null);
  const [text, setText] = useState("");
  const [category, setCategory] = useState("");
  const [explanation, setExplanation] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // A refreshed queue can show that another report already failed this Handoff.
  const mode = requested === "declare" && !canDeclare ? null : requested;
  const declaration = mode === "declare" && text.trim() && isFailureCategory(category) && explanation.trim()
    ? { resolution: text.trim(), category, explanation: explanation.trim(), confirmed: true as const }
    : null;
  useUnsavedChangesWarning(Boolean(mode && (text.trim() || (mode === "declare" && explanation.trim()))) && !saved);

  useEffect(() => {
    const modal = dialog.current;
    if (!confirming || !modal || modal.open) return;
    modal.showModal();
    cancelButton.current?.focus();
  }, [confirming]);

  function closeConfirmation() {
    dialog.current?.close();
    setConfirming(false);
  }

  async function save(action: ReportAction["action"]) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError("");
    try {
      const content = action === "note" ? { note: text.trim() }
        : action === "resolve" ? { resolution: text.trim() }
        : action === "resolve-and-declare-failure" ? declaration : {};
      await api.patch("/api/admin/reports", { id, revision, action, ...content });
      setSaved(true);
      router.refresh();
    } catch (failure) {
      setError(getApiErrorMessage(failure, "We couldn’t confirm this update. Reload to check the report."));
      busy.current = false;
      setSaving(false);
      if (action === "resolve-and-declare-failure") {
        // The outcome is stale or unknown: show the authoritative report and Handoff before any retry.
        closeConfirmation();
        router.refresh();
      }
    }
  }

  // Every mode starts empty, so no draft carries into a message for someone else.
  function open(next: Mode | null) {
    setRequested(next);
    setText("");
    setCategory("");
    setExplanation("");
    setError("");
  }

  return <div className="mt-4">
    <fieldset disabled={saving} className="flex flex-wrap gap-2">
      <legend className="sr-only">Report actions</legend>
      {!mode ? <>
        {revision === 0 && <button className={button} onClick={() => save("review")}>Start Review</button>}
        <button className={button} onClick={() => open("note")}>Add Internal Note</button>
        <button className={button} onClick={() => open("resolve")}>Resolve Report</button>
        {canDeclare && <button className={`${button} border-rose-300 text-rose-800 hover:bg-rose-50`} onClick={() => open("declare")}>
          Resolve and Declare Failed Handoff
        </button>}
      </> : <div className="w-full">
        <label className="block font-bold">
          {mode === "note" ? "Internal note · Admins only" : "Resolution · Visible to the reporter"}
          <textarea autoComplete="off" rows={3} maxLength={reportTextLimit} value={text} onChange={event => setText(event.target.value)}
            className={field} />
        </label>
        <p className="my-2 text-xs text-slate-600">{mode === "note"
          ? "Saving a note marks this report as in review."
          : mode === "resolve"
            ? "Explain the decision and any next steps. This closes the report permanently and notifies only the reporter in BidLane. The sale stays unchanged."
            : "Explain the decision to the reporter. The category and reason below stay with independent administrators."}</p>
        {mode === "declare" && <>
          <fieldset className="mt-4">
            <legend className="font-bold">Failure reason · Admins only</legend>
            <label className="mt-2 block font-bold">
              Failure category
              <select value={category} onChange={event => setCategory(event.target.value)} className={field}>
                <option value="">Choose a category</option>
                {Object.entries(failureCategories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="mt-3 block font-bold">
              Explanation
              <textarea autoComplete="off" rows={3} maxLength={reportTextLimit} value={explanation}
                onChange={event => setExplanation(event.target.value)} className={field} />
            </label>
            <p className="my-2 text-xs text-slate-600">Both are required, including for Other. They’re recorded permanently with your name and the time.</p>
          </fieldset>
        </>}
        <div className="flex flex-wrap items-center gap-4">
          {mode === "declare"
            ? <button disabled={!declaration} className={primary} onClick={() => setConfirming(true)}>Review Declaration</button>
            : <button disabled={!text.trim()} className={primary} onClick={() => save(mode)}>
              {mode === "note" ? "Save Note" : "Confirm Resolution"}
            </button>}
          <button className="font-bold underline" onClick={() => open(null)}>Cancel</button>
        </div>
      </div>}
    </fieldset>
    {confirming && <dialog
      ref={dialog}
      aria-labelledby={`${id}-declare-title`}
      onCancel={event => {
        event.preventDefault();
        if (!busy.current) closeConfirmation();
      }}
      className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain rounded-xl bg-white p-5 text-sm text-slate-950 shadow-xl backdrop:bg-black/60 sm:p-6"
    >
      <h3 id={`${id}-declare-title`} className="text-lg font-bold">Declare a Failed Handoff for the {vehicle}?</h3>
      <ul className="mt-3 list-disc space-y-2 pl-5 leading-6 text-slate-700">
        <li>This is permanent. No one can reverse it, and later reports can’t repeat it.</li>
        <li>The Completion checklist becomes read-only. Earlier Confirmations are kept.</li>
        <li>Completion reminders stop for good.</li>
        <li>The buyer and seller each get a Handoff failure notification. Only the reporter sees your resolution.</li>
        <li>The seller can relist the vehicle through Review. The Auction stays Sold in public.</li>
      </ul>
      <div className="mt-5 flex flex-wrap justify-end gap-3">
        <button ref={cancelButton} type="button" aria-disabled={saving} className={button}
          onClick={() => { if (!busy.current) closeConfirmation(); }}>Cancel</button>
        <button type="button" disabled={saving} className="rounded-lg bg-rose-700 px-4 py-2 font-bold text-white hover:bg-rose-800 disabled:opacity-60"
          onClick={() => save("resolve-and-declare-failure")}>Declare Failed Handoff</button>
      </div>
    </dialog>}
    {saving && <p role="status" className="mt-2">{saved ? "Report updated." : "Saving…"}</p>}
    {error && <p role="alert" className="mt-2 text-rose-700">{error} <button className="font-bold underline" onClick={() => router.refresh()}>Reload Queue</button></p>}
  </div>;
}
