"use client";

import { useForm, type SubmitHandler } from "react-hook-form";
import { useId } from "react";
import { FiLoader } from "react-icons/fi";
import { useAuctionView } from "@/app/context/AuctionContext";
import type { CommentResponse } from "@/domain/types/auction-events";
import type { CommentFormValues } from "@/domain/types/forms";
import { commentRequestSchema, MAX_COMMENT_LENGTH } from "@/domain/schemas/auction";
import { validationMessage } from "@/domain/schemas/common";
import useUnsavedChangesWarning from "@/app/hooks/useUnsavedChangesWarning";
import { awaitingRetry, uncertainWriteMessage, useClientWrite, type WriteState } from "@/app/hooks/client-write";

const primaryButton = "inline-flex items-center gap-2 rounded-lg bg-amber-400 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 aria-disabled:cursor-wait aria-disabled:opacity-60";

export default function CommentForm({ listingId }: { listingId: string }) {
  const { acceptComment } = useAuctionView();
  const [posting, write] = useClientWrite<CommentResponse>({
    failureMessage: "The comment could not be posted. Please try again.",
  });
  const sending = posting.status === "sending";
  // An uncertain comment may have committed. It keeps the exact text and key
  // until a retry settles it or the commenter discards it.
  const uncertain = awaitingRetry(posting);
  const inputId = useId();

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<CommentFormValues>({
    defaultValues: {
      comment: "",
    },
  });

  useUnsavedChangesWarning(isDirty || uncertain);

  function settle(outcome: WriteState<CommentResponse>) {
    if (outcome.status !== "settled") return;
    // The Auction view de-duplicates by id, so a replay whose comment already
    // arrived as a Real-time update is shown once.
    acceptComment(outcome.result.comment);
    reset({ comment: "" });
  }

  const onSubmit: SubmitHandler<CommentFormValues> = async (formData) => {
    if (write.state.status === "sending" || awaitingRetry(write.state)) return;
    // A new comment starts a fresh write, clearing a rejected or settled one.
    write.discard();
    settle(await write.send({
      method: "post", url: "/api/comments", key: { header: "Idempotency-Key" },
      body: { ...formData, listingId },
    }));
  };

  const postError = posting.status === "rejected" ? posting.message
    : posting.status === "uncertain" ? uncertainWriteMessage("your comment was posted", "comment")
    : "";
  const error = errors.comment?.message || postError;

  return (
    <form
      onSubmit={(event) => {
        if (sending || uncertain) {
          event.preventDefault();
          return;
        }
        void handleSubmit(onSubmit, () => write.discard())(event);
      }}
      className="space-y-2"
    >
      <label htmlFor={inputId} className="block text-sm font-semibold text-slate-950">Your Comment</label>
      <textarea
        id={inputId}
        rows={3}
        autoComplete="off"
        maxLength={MAX_COMMENT_LENGTH}
        readOnly={sending || uncertain}
        aria-required="true"
        aria-invalid={Boolean(errors.comment)}
        aria-describedby={error ? `${inputId}-error` : undefined}
        {...register("comment", {
          validate: (value) => validationMessage(commentRequestSchema.shape.comment, value),
        })}
        className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-base text-slate-950 read-only:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 aria-[invalid=true]:border-rose-600"
      />
      {error && (
        <p id={`${inputId}-error`} role="alert" className="text-sm text-rose-700">
          {error}
        </p>
      )}
      {uncertain ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" aria-disabled={sending} className={primaryButton} onClick={async () => {
            if (write.state.status === "sending") return;
            settle(await write.retry());
          }}>
            {sending ? <><FiLoader aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> Posting…</> : "Retry Same Comment"}
          </button>
          <button
            type="button"
            disabled={sending}
            onClick={() => write.discard()}
            className="rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:opacity-50"
          >
            Discard Unconfirmed Comment
          </button>
        </div>
      ) : (
        <button type="submit" aria-disabled={sending} className={primaryButton}>
          {sending ? <><FiLoader aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> Posting…</> : "Post Comment"}
        </button>
      )}
      <p role="status" className="sr-only">{sending ? "Posting comment…" : posting.status === "settled" ? "Comment posted." : ""}</p>
    </form>
  );
}
