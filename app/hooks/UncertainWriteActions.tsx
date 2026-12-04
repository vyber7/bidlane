"use client";

import type { ReactNode } from "react";

const tones = {
  amber: {
    retry: "inline-flex items-center justify-center gap-2 rounded-lg bg-amber-400 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:cursor-not-allowed disabled:opacity-50",
    discard: "rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:opacity-50",
  },
  slate: {
    retry: "rounded-lg bg-slate-950 px-5 py-3 text-sm font-bold text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950 disabled:opacity-50",
    discard: "rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-950 disabled:opacity-50",
  },
} as const;

/**
 * The controls for an Uncertain write (see `client-write`): "Retry Same <noun>"
 * resends exactly what was sent under the same key, and "Discard Unconfirmed
 * <noun>" gives up on settling it. Both are disabled while a retry is sending.
 * The caller lays the buttons out and shows `uncertainWriteMessage` with its
 * other errors.
 */
export default function UncertainWriteActions({ noun, sending, sendingLabel, onRetry, onDiscard, tone = "amber" }: {
  /** What was written, as shown in the button labels: "Comment", "Bid", "Save". */
  noun: string;
  sending: boolean;
  /** The Retry button's content while the retry is sending. */
  sendingLabel: ReactNode;
  onRetry: () => void;
  /** Omit for a form that offers no discard, such as the bid review. */
  onDiscard?: () => void;
  tone?: keyof typeof tones;
}) {
  const classes = tones[tone];
  return <>
    <button type="button" disabled={sending} onClick={onRetry} className={classes.retry}>
      {sending ? sendingLabel : `Retry Same ${noun}`}
    </button>
    {onDiscard && <button type="button" disabled={sending} onClick={onDiscard} className={classes.discard}>
      Discard Unconfirmed {noun}
    </button>}
  </>;
}
