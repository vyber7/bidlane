"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import LocalTime from "@/app/components/LocalTime";
import { api, getApiErrorMessage } from "@/app/hooks/api-client";
import { scopes, type Scope, type PreviewAccount, type SanctionAction } from "@/domain/schemas/sanction";

type Props = { report: string; account: PreviewAccount } | { decision: string; scope: Scope; target: string };
const button = "rounded-lg border border-slate-300 px-4 py-2 font-bold hover:bg-slate-100 disabled:opacity-50";
const field = "mt-1 block w-full rounded-lg border-slate-300 text-sm";

export default function DecisionForm(props: Props) {
  const router = useRouter();
  const [scope, choose] = useState<Scope | null>(null);
  const [pending, review] = useState<SanctionAction | null>(null);
  const [indefinite, setIndefinite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const account = "account" in props ? props.account : null;
  function cancel() {
    choose(null);
    review(null);
    setIndefinite(false);
    setError("");
  }
  function preview(form: FormData) {
    const grounds = String(form.get("grounds")).trim();
    if (!grounds) return setError("Enter private grounds.");
    setError("");
    if ("decision" in props) return review({ action: "lift", decision: props.decision, grounds, confirmed: true });
    if (!scope) return;
    const message = String(form.get("message")).trim();
    if (!message) return setError("Enter a message for the participant.");
    const date = new Date(String(form.get("end")));
    if (!indefinite && !(date.getTime() > Date.now())) return setError("Choose a future end time.");
    review({
      action: "restrict",
      report: props.report,
      target: props.account.id,
      scope,
      grounds,
      message,
      confirmed: true,
      end: indefinite ? null : date.toISOString(),
      revision: props.account.revisions[scope],
      schedules: scope === "selling" ? props.account.schedules.map((s) => s.key) : [],
    });
  }
  async function confirm() {
    if (!pending || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.post("/api/admin/sanctions", pending);
      setSaved(true);
      router.refresh();
    } catch (e) {
      setError(getApiErrorMessage(e, "Could not verify the decision. Refresh before retrying."));
      review(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  if (saved) return <p role="status">Decision saved.</p>;
  return (
    <div className="mt-3 space-y-3">
      {account && <p>Current restrictions · {account.active.join(", ") || "None"}</p>}
      {!scope ? (
        <div className="flex flex-wrap gap-2">
          {"decision" in props ? (
            <button className={button} onClick={() => choose(props.scope)}>
              Lift Restriction
            </button>
          ) : (
            scopes.map((s) => (
              <button
                key={s}
                className={button}
                disabled={props.account.active.includes(s)}
                onClick={() => choose(s)}
              >
                {s === "selling" ? "Restrict Selling" : "Restrict Bidding"}
              </button>
            ))
          )}
        </div>
      ) : (
        <>
          <form
            hidden={!!pending}
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              preview(new FormData(event.currentTarget));
            }}
          >
            <label className="block">
              Private grounds
              <textarea className={field} name="grounds" maxLength={2000} required />
            </label>
            {account && (
              <>
                <label className="block">
                  Message to participant
                  <textarea className={field} name="message" maxLength={2000} required />
                </label>
                <p>Keep reporter details and private evidence out of this message.</p>
                <label className="block">
                  End in your local time
                  <input type="datetime-local" className={field} name="end" disabled={indefinite} required />
                </label>
                <label className="block">
                  <input type="checkbox" checked={indefinite} onChange={(e) => setIndefinite(e.target.checked)} />{" "}
                  Until lifted
                </label>
              </>
            )}
            <button className={button}>Review Decision</button>
          </form>
          {pending && (
            <div className="space-y-2 rounded-xl bg-amber-50 p-4">
              <strong>
                {pending.action === "lift" ? "Restore" : "Restrict"} {scope} for{" "}
                {"decision" in props ? props.target : props.account.name + " · " + props.account.id}
              </strong>
              <p>Private grounds · {pending.grounds}</p>
              {pending.action === "restrict" && (
                <>
                  <p>Visible to participant · {pending.message}</p>
                  <p>
                    {pending.end ? (
                      <>
                        Until <LocalTime date={pending.end} />
                      </>
                    ) : (
                      "Until lifted"
                    )}
                  </p>
                  {scope === "selling" && (
                    <>
                      <p>Scheduled starts to cancel permanently ({pending.schedules.length})</p>
                      <ul>
                        {account?.schedules.map((s) => (
                          <li key={s.key}>{s.title}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}
              <button
                disabled={busy}
                className="rounded-lg bg-slate-950 px-4 py-2 font-bold text-white"
                onClick={confirm}
              >
                {pending.action === "lift" ? "Confirm Lift" : "Confirm Restriction"}
              </button>
            </div>
          )}
          <button disabled={busy} className="underline" onClick={cancel}>
            Cancel
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="text-rose-800">
          {error}
        </p>
      )}
    </div>
  );
}
