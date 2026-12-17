"use client";

import LocalTime from "@/app/components/LocalTime";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FiCheckCircle } from "react-icons/fi";
import {
  completedStepCount,
  completionSteps,
  type CompletionStep,
  type TransactionCompletion,
  type TransactionRole,
} from "@/domain/listing/transaction-completion";

type Props = {
  listingId: string;
  role: TransactionRole;
  initialCompletion: TransactionCompletion;
  initialFailed?: boolean;
};

async function readResponse(response: Response): Promise<{ completion: TransactionCompletion; failed: boolean }> {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Unable to update the checklist. Please try again.");
  return body;
}

export default function CompletionChecklist({ listingId, role, initialCompletion, initialFailed = false }: Props) {
  const router = useRouter();
  const [observedFailure, setObservedFailure] = useState(false);
  const failed = initialFailed || observedFailure;
  const [progress, setCompletion] = useState(initialCompletion);
  const completion = initialFailed ? initialCompletion : progress;
  const [saving, setSaving] = useState<CompletionStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const checklist = useRef<HTMLElement>(null);
  const latestCompletion = useRef(initialCompletion);
  const busy = useRef(false);
  const sequence = useRef(0);
  const endpoint = `/api/listing/${listingId}/completion`;
  const counterparty = role === "buyer" ? "seller" : "buyer";
  const count = completedStepCount(completion);

  useEffect(() => {
    if (failed) return;
    const controller = new AbortController();
    let active = true;
    let timer: number | undefined;
    const refresh = async () => {
      if (busy.current || document.visibilityState === "hidden") return;
      const version = ++sequence.current;
      try {
        const { completion: result, failed } = await readResponse(await fetch(endpoint, { cache: "no-store", signal: controller.signal }));
        if (active && version === sequence.current) {
          if (failed) {
            setObservedFailure(true);
            router.refresh();
          }
          const updates = completionSteps.flatMap(({ id, title }) => {
            const confirmed = Boolean(result[id][counterparty]);
            if (confirmed === Boolean(latestCompletion.current[id][counterparty])) return [];
            return [confirmed ? `Your ${counterparty} confirmed ${title.toLowerCase()}.` : `Your ${counterparty} reopened ${title.toLowerCase()}.`];
          });
          latestCompletion.current = result;
          setCompletion(result);
          setError(null);
          if (updates.length) setNotice(updates.join(" "));
        }
      } catch {
        if (active && version === sequence.current) setError("Unable to refresh shared progress. Your last loaded checklist is shown. Refresh the page to try again.");
      }
    };
    const startPolling = () => {
      if (timer !== undefined) return;
      void refresh();
      timer = window.setInterval(() => void refresh(), 20_000);
      window.addEventListener("focus", refresh);
      document.addEventListener("visibilitychange", refresh);
    };
    const stopPolling = () => {
      window.clearInterval(timer);
      timer = undefined;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
    let observer: IntersectionObserver | undefined;
    if (checklist.current && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(([entry]) => {
        if (!active || !entry) return;
        if (entry.isIntersecting) startPolling();
        else stopPolling();
      });
      observer.observe(checklist.current);
    } else {
      startPolling();
    }
    return () => {
      active = false;
      controller.abort();
      observer?.disconnect();
      stopPolling();
    };
  }, [counterparty, endpoint, failed, router]);

  async function confirm(step: CompletionStep, completed: boolean) {
    if (failed || busy.current) return;
    busy.current = true;
    const version = ++sequence.current;
    setSaving(step);
    setError(null);
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step, completed }),
      });
      if (response.status === 409) {
        setObservedFailure(true);
        router.refresh();
        const current = await readResponse(await fetch(endpoint, { cache: "no-store" }));
        setCompletion(current.completion);
        return;
      }
      const { completion: result } = await readResponse(response);
      if (version === sequence.current) {
        latestCompletion.current = result;
        setCompletion(result);
        setNotice(completed ? "Your confirmation was saved and shared." : "Your confirmation was removed.");
      }
    } catch (failure) {
      if (version === sequence.current) setError(failure instanceof Error ? failure.message : "Unable to save your confirmation. Please try again.");
    } finally {
      busy.current = false;
      setSaving(null);
    }
  }

  return (
    <section ref={checklist} className="mt-5 rounded-xl border border-gray-200 bg-white p-4 sm:p-5" aria-label="Shared completion checklist">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-bold text-gray-950">Completion Checklist</h4>
        <span aria-live="polite" className={`rounded-full px-2.5 py-1 text-xs font-bold tabular-nums ${failed ? "bg-red-50 text-red-800" : count === 3 ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>
          {failed ? "Failed handoff" : count === 3 ? "Transaction complete" : `${count} of 3 steps complete`}
        </span>
      </div>
      <p className="mt-2 text-xs leading-5 text-gray-500">{failed ? "This checklist is permanently read-only. Earlier confirmations are shown below." : <>Your {counterparty} gets a notification when you confirm a step. Each step is complete when you both confirm it. Arrange payment and handoff directly.</>}</p>
      <ul className="mt-2 divide-y divide-gray-100">
        {completionSteps.map(({ id, title, description }) => {
          const own = completion[id][role];
          const other = completion[id][counterparty];
          return (
            <li key={id} className="py-4 last:pb-0">
              <div className="flex items-center gap-2">
                <FiCheckCircle aria-hidden="true" className={own && other ? "text-emerald-600" : "text-gray-300"} />
                <h5 className="text-sm font-bold text-gray-950">{title}</h5>
                {own && other && <span className="text-xs font-semibold text-emerald-700">Complete</span>}
              </div>
              {!failed && <p className="mt-1 text-xs leading-5 text-gray-500">{description}</p>}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-gray-900">
                    <input
                      type="checkbox"
                      checked={Boolean(own)}
                      disabled={failed || saving !== null}
                      onChange={(event) => void confirm(id, event.target.checked)}
                      className="h-4 w-4 rounded border-gray-300 text-gray-950 focus:ring-gray-900 disabled:cursor-not-allowed"
                    />
                    Confirm {title.toLowerCase()}{" "}<span className="sr-only">as {role}</span>
                  </label>
                  {(saving === id || own) && <span className="text-xs text-gray-500">{saving === id ? "Saving…" : "You confirmed"}</span>}
                </div>
                <span className={`text-xs ${other ? "text-emerald-700" : "text-gray-500"}`}>
                  {other ? `${counterparty === "buyer" ? "Buyer" : "Seller"} confirmed` : failed ? `No confirmation from ${counterparty}` : `Waiting for ${counterparty}`}
                </span>
              </div>
              {(own || other) && <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
                {([role, counterparty] as const).map((party) => {
                  const at = completion[id][party];
                  return at ? <span key={party}>{party === role ? "You" : party === "buyer" ? "Buyer" : "Seller"}: <LocalTime date={at} /></span> : null;
                })}
              </div>}
            </li>
          );
        })}
      </ul>
      {!failed && <p role="status" className="mt-3 text-xs text-gray-600">{notice || "Progress refreshes automatically. Uncheck your confirmation to reopen a step."}</p>}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </section>
  );
}
