"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { FiFlag, FiLock } from "react-icons/fi";
import LocalTime from "@/app/components/LocalTime";
import { api, getApiErrorMessage } from "@/app/hooks/api-client";
import useUnsavedChangesWarning from "@/app/hooks/useUnsavedChangesWarning";
import type { TransactionRole } from "@/domain/listing/transaction-completion";
import {
  canReportCategory, problemCategories, reportAnchor, reportStatuses, reportTextLimit, type ProblemCategory, type ProblemReport,
} from "@/domain/listing/problem-report";

const field = "mt-1.5 block w-full rounded-lg border-gray-300 text-sm font-normal focus:border-amber-600 focus:ring-amber-600";

// The inbox link can arrive before the private reports have streamed in.
function revealLinkedReport(element: HTMLDivElement | null) {
  if (element && window.location.hash === `#${element.id}`) {
    element.scrollIntoView({ behavior: "instant" });
  }
}

export default function ProblemReports({ listingId, role, reports }: {
  listingId: string; role: TransactionRole; reports: ProblemReport[];
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState<ProblemReport | null>(null);
  const busy = useRef(false);
  useUnsavedChangesWarning(Boolean(description.trim()));
  const latest = reports[0];
  const history = submitted && submitted.number > (latest?.number ?? 0) ? [submitted, ...reports] : reports;
  const canSubmit = !history.length || history[0].status === "resolved";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    if (!description.trim()) return setError("Describe what happened.");
    const category = new FormData(event.currentTarget).get("category");
    setError("");
    busy.current = true;
    setSaving(true);
    try {
      const { data } = await api.post<{ report: ProblemReport }>(`/api/listing/${listingId}/reports`, {
        category, description: description.trim(), number: (history[0]?.number ?? 0) + 1,
      });
      setSubmitted(data.report);
      setDescription("");
      setEditing(false);
      router.refresh();
    } catch (failure) {
      setError(getApiErrorMessage(failure, "We couldn’t confirm receipt. Retry your report or reload to check its status."));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return <section aria-label="Private problem reports" className="mt-3 text-sm text-gray-700">
    <p role="status" className="sr-only">{submitted && "Report received by BidLane."}</p>
    {history.map(report => <div key={report.number} id={reportAnchor(listingId, report.number)} ref={revealLinkedReport}
      className="mb-3 border-l-2 border-gray-300 pl-4 target:border-amber-500">
      <div className="flex flex-wrap items-center gap-2">
        <FiLock aria-hidden="true" />
        <h4 className="font-bold text-gray-950">Your Private Report</h4>
        <span className={report.status === "resolved" ? "text-emerald-800" : "text-amber-800"}>{reportStatuses[report.status]}</span>
      </div>
      <details className="mt-1">
        <summary className="cursor-pointer break-words">{problemCategories[report.category]} · <LocalTime date={report.createdAt} format="date" /></summary>
        <p className="mt-2 whitespace-pre-wrap break-words">{report.description}</p>
      </details>
      {report.status !== "resolved" && <p className="mt-2 text-xs">We’ll notify you in BidLane when we resolve your report. <button className="font-bold underline" onClick={() => router.refresh()}>Refresh Status</button></p>}
      {report.resolution && <div className="mt-2">
        <p className="font-semibold">BidLane’s resolution {report.resolvedAt && <>· <LocalTime date={report.resolvedAt} format="date" /></>}</p>
        <p className="mt-1 whitespace-pre-wrap break-words">{report.resolution}</p>
      </div>}
    </div>)}
    {canSubmit && (editing ? (
      <form onSubmit={submit} className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
        <h4 className="flex items-center gap-2 font-bold text-gray-950"><FiLock aria-hidden="true" /> Report a Problem</h4>
        <p className="mt-1 max-w-prose text-xs leading-5">Only you and BidLane support can see this report. Reporting leaves the auction result and shared checklist unchanged.</p>
        <fieldset disabled={saving} className="mt-4 space-y-4">
          <label className="block font-semibold">Problem category
            <select name="category" className={field} required defaultValue="">
              <option value="" disabled>Choose a category</option>
              {(Object.keys(problemCategories) as ProblemCategory[]).filter(key => canReportCategory(role, key)).map(key =>
                <option key={key} value={key}>{problemCategories[key]}</option>)}
            </select>
          </label>
          <label className="block font-semibold">What happened?
            <textarea autoComplete="off" required maxLength={reportTextLimit} rows={4} className={field} value={description}
              onChange={event => setDescription(event.target.value)} />
          </label>
          <p className="text-xs leading-5">Include dates and what you’ve tried. Leave out bank details, ID numbers, and passwords.</p>
          <div className="flex flex-wrap items-center gap-4">
            <button className="rounded-lg bg-gray-950 px-4 py-2 font-bold text-white hover:bg-gray-800 disabled:opacity-60">{saving ? "Submitting…" : "Submit Report"}</button>
            <button type="button" className="font-bold underline" onClick={() => { setDescription(""); setError(""); setEditing(false); }}>Cancel</button>
          </div>
        </fieldset>
        {error && <p role="alert" className="mt-3 text-red-700">{error}</p>}
      </form>
    ) : (
      <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-2 py-2 font-semibold hover:text-gray-950 hover:underline">
        <FiFlag aria-hidden="true" /> Report a Problem
      </button>
    ))}
  </section>;
}
