"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getApiErrorMessage } from "@/app/hooks/api-client";
import useUnsavedChangesWarning from "@/app/hooks/useUnsavedChangesWarning";
import { reportTextLimit } from "@/domain/listing/problem-report";

const button = "rounded-lg border border-slate-300 px-4 py-2 font-bold hover:bg-slate-50 disabled:opacity-60";

export default function ReportActions({ id, revision }: { id: string; revision: number }) {
  const router = useRouter();
  const busy = useRef(false);
  const [mode, setMode] = useState<"note" | "resolve" | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  useUnsavedChangesWarning(Boolean(text.trim()) && !saved);

  async function save(action: "review" | "note" | "resolve") {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError("");
    try {
      const content = action === "note" ? { note: text.trim() } : action === "resolve" ? { resolution: text.trim() } : {};
      await api.patch("/api/admin/reports", { id, revision, action, ...content });
      setSaved(true);
      router.refresh();
    } catch (failure) {
      setError(getApiErrorMessage(failure, "We couldn’t confirm this update. Reload to check the report."));
      busy.current = false;
      setSaving(false);
    }
  }

  return <div className="mt-4">
    <fieldset disabled={saving} className="flex flex-wrap gap-2">
      <legend className="sr-only">Report actions</legend>
      {!mode ? <>
        {revision === 0 && <button className={button} onClick={() => save("review")}>Start Review</button>}
        <button className={button} onClick={() => setMode("note")}>Add Internal Note</button>
        <button className={button} onClick={() => setMode("resolve")}>Resolve Report</button>
      </> : <div className="w-full">
        <label className="block font-bold">
          {mode === "note" ? "Internal note · Admins only" : "Resolution · Visible to the reporter"}
          <textarea autoComplete="off" rows={3} maxLength={reportTextLimit} value={text} onChange={event => setText(event.target.value)}
            className="mt-2 block w-full rounded-lg border-slate-300 text-sm font-normal focus:border-amber-600 focus:ring-amber-600" />
        </label>
        <p className="my-2 text-xs text-slate-600">{mode === "note"
          ? "Saving a note marks this report as in review."
          : "Explain the decision and any next steps. This closes the report permanently and notifies only the reporter in BidLane. The sale stays unchanged."}</p>
        <div className="flex flex-wrap items-center gap-4">
          <button disabled={!text.trim()} className="rounded-lg bg-slate-950 px-4 py-2 font-bold text-white hover:bg-slate-800 disabled:opacity-60"
            onClick={() => save(mode)}>{mode === "note" ? "Save Note" : "Confirm Resolution"}</button>
          <button className="font-bold underline" onClick={() => { setMode(null); setText(""); setError(""); }}>Cancel</button>
        </div>
      </div>}
    </fieldset>
    {saving && <p role="status" className="mt-2">{saved ? "Report updated." : "Saving…"}</p>}
    {error && <p role="alert" className="mt-2 text-rose-700">{error} <button className="font-bold underline" onClick={() => router.refresh()}>Reload Queue</button></p>}
  </div>;
}
