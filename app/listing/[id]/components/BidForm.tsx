"use client";

import { listingTitle } from "@/domain/listing/listing-display";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { toast } from "react-hot-toast";
import { useAuctionView } from "@/app/context/AuctionContext";
import { formatAmount, formatPrice } from "@/domain/utils/format";
import type { AcceptedBidResponse } from "@/domain/types/auction-events";
import type { BidFormValues } from "@/domain/types/forms";
import { bidRequestSchema } from "@/domain/schemas/auction";
import { validationMessage } from "@/domain/schemas/common";
import Link from "next/link";
import { EXTENSION_WINDOW_MS } from "@/domain/auction/auction-lifecycle";
import { awaitingRetry, uncertainWriteMessage, useClientWrite } from "@/app/hooks/client-write";
import UncertainWriteActions from "@/app/hooks/UncertainWriteActions";

const extensionMinutes = EXTENSION_WINDOW_MS / 60_000;

function parseBidAmount(text: string) {
  return /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text) ? Number(text.replaceAll(",", "")) : NaN;
}

function formatBidInput(input: HTMLInputElement, event: InputEvent) {
  const { value, selectionStart } = input;
  // A digit edit can move existing separators. Never reinterpret malformed pasted amounts.
  const editingDigits = event.inputType?.startsWith("delete") || /^\d+$/.test(event.data ?? "");
  const amount = parseBidAmount(editingDigits ? value.replaceAll(",", "") : value);
  if (!Number.isSafeInteger(amount) || selectionStart === null) return;

  const formatted = formatAmount(amount);
  if (formatted === value) return;
  const digitsBefore = value.slice(0, selectionStart).replaceAll(",", "").length;
  let caret = 0;
  for (let digits = 0; digits < digitsBefore && caret < formatted.length; caret++) {
    if (formatted[caret] !== ",") digits++;
  }
  if (formatted[caret] === "," && event.inputType === "deleteContentForward") caret++;
  input.value = formatted;
  input.setSelectionRange(caret, caret);
}

const primaryButton = "rounded-lg bg-amber-400 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:cursor-not-allowed disabled:opacity-50";

export default function BidForm({ emailVerified = false }: { emailVerified?: boolean }) {
  const { listing, viewerId, display, acceptBid } = useAuctionView();
  const minimumBid = display.minimumBid;
  const canBid = minimumBid !== null;
  const router = useRouter();
  const [review, setReview] = useState<{ amount: number; minimumBid: number } | null>(null);
  const [placement, bid] = useClientWrite<AcceptedBidResponse>({
    failureMessage: "Your bid could not be placed. Check the current price and try again.",
  });
  const [acceptedAmount, setAcceptedAmount] = useState<number | null>(null);
  const isLoading = placement.status === "sending";
  // An uncertain bid may have committed. It keeps the exact reviewed amount
  // and key until a retry settles it, even after the Auction moves to Closing.
  const uncertain = awaitingRetry(placement);
  const requestError = placement.status === "rejected" ? placement.message
    : placement.status === "uncertain" ? uncertainWriteMessage("your bid was accepted", "bid")
    : null;
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const restoreFocus = useRef(false);
  const { register, handleSubmit, reset, setFocus, setValue, formState: { errors } } = useForm<BidFormValues>();
  const minimumChanged = canBid && review !== null && review.minimumBid !== minimumBid;
  const leading = !!viewerId && listing.highestBidderId === viewerId;

  useEffect(() => {
    if (review) reviewHeading.current?.focus();
    else if (restoreFocus.current) {
      setFocus("bidAmount");
      restoreFocus.current = false;
    }
  }, [review, setFocus]);

  function closeReview() {
    restoreFocus.current = true;
    setReview(null);
  }

  async function confirmBid() {
    // Check again at the moment of confirmation; live events can change the
    // minimum while the bidder is reviewing. Never silently raise their bid.
    if (!review || bid.state.status === "sending") return;
    const retrying = bid.state.status === "uncertain";
    if (!retrying && (!canBid || !emailVerified || minimumChanged || review.amount < (minimumBid ?? Infinity))) return;
    const outcome = retrying ? await bid.retry() : await bid.send({
      method: "post", url: "/api/place-bid", key: { header: "Idempotency-Key" },
      body: { bidAmount: review.amount, listingId: listing.id },
    });
    if (outcome.status === "settled") {
      acceptBid(outcome.result);
      setAcceptedAmount(outcome.result.bid.amount);
      reset();
      closeReview();
      router.refresh();
      toast.success("Bid placed successfully!");
    } else if (outcome.status === "rejected" || outcome.status === "uncertain") {
      if (outcome.status === "rejected") closeReview();
      // Recover a price change missed by the live connection. The server still
      // validates the exact confirmed amount if it changes during the request.
      router.refresh();
      toast.error(outcome.message);
    }
  }

  if (display.group !== "live" && !uncertain && acceptedAmount === null) return null;

  const bidAmountField = register("bidAmount", {
    required: "Enter your bid amount.",
    validate: (text) => {
      const amount = parseBidAmount(text);
      const valid = validationMessage(bidRequestSchema.shape.bidAmount, amount);
      if (valid !== true) return valid;
      return minimumBid === null || amount >= minimumBid || `Your bid must be at least ${formatPrice(minimumBid)}.`;
    },
  });

  return (
    <div className="mt-3 space-y-4">
      {(acceptedAmount !== null || leading) && (
        <div role="status" className={`rounded-lg border p-4 text-sm ${leading ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-950"}`}>
          {acceptedAmount !== null && <p>Your bid of {formatPrice(acceptedAmount)} was accepted.</p>}
          <p className="font-bold">{leading ? "You’re leading" : "You’ve been outbid"}</p>
          <p>{leading ? "Keep an eye on the auction until it closes." : "Review the current price before bidding again."}</p>
        </div>
      )}
      {!emailVerified && <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm">Verify your email before placing a new bid. <Link href="/account/profile" className="font-bold underline">Verify email in your profile</Link>.</p>}
      <form noValidate onSubmit={(event) => {
        void handleSubmit(({ bidAmount }) => {
          if (!canBid || !emailVerified || minimumBid === null || review || bid.state.status === "sending" || uncertain) return;
          // A new review starts a fresh bid, clearing a rejected or settled one.
          bid.discard();
          setReview({ amount: parseBidAmount(bidAmount), minimumBid });
        })(event);
      }}>
        <label htmlFor="bidAmount" className="block text-sm font-semibold text-slate-950">Your bid amount in dollars</label>
        {minimumBid !== null && (
          <p id="bid-minimum" className="mb-2 mt-1 text-sm text-slate-600">{`Minimum next bid: ${formatPrice(minimumBid)}`}</p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="bidAmount" type="text" inputMode="numeric" autoComplete="off"
            placeholder={canBid ? `e.g. ${formatAmount(minimumBid)}…` : undefined}
            aria-invalid={!!errors.bidAmount} aria-describedby={[minimumBid !== null && "bid-minimum", errors.bidAmount && "bid-error"].filter(Boolean).join(" ") || undefined}
            {...bidAmountField}
            onChange={(event) => {
              formatBidInput(event.currentTarget, event.nativeEvent as InputEvent);
              void bidAmountField.onChange(event);
            }}
            disabled={!canBid || !emailVerified || review !== null || isLoading}
            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-3 font-semibold text-slate-950 focus:border-amber-500 focus:ring-amber-500 disabled:bg-slate-100 disabled:text-slate-500"
          />
          <button type="submit" disabled={!canBid || !emailVerified || review !== null || isLoading} className={primaryButton}>Review Bid</button>
        </div>
        {errors.bidAmount && <p id="bid-error" role="alert" className="mt-2 text-sm text-rose-700">{errors.bidAmount.message}</p>}
      </form>
      <p className="text-xs leading-5 text-slate-500">BidLane currently charges no platform fees. Accepted bids in the final {extensionMinutes} minutes reset the timer to {extensionMinutes} minutes. A sale requires any reserve to be met. <Link href="/faq#auction-rules" className="font-semibold text-slate-900 underline decoration-amber-400 underline-offset-4">Read the auction rules</Link> · <Link href="/faq#fees" className="font-semibold text-slate-900 underline decoration-amber-400 underline-offset-4">Payment & costs</Link></p>
      {requestError && <p role="alert" className="text-sm text-rose-700">{requestError}</p>}
      {review && (
        <section aria-labelledby="bid-review-title" aria-busy={isLoading} className="space-y-4 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:p-5">
          <h3 id="bid-review-title" ref={reviewHeading} tabIndex={-1} className="text-lg font-bold text-slate-950 focus:outline-none">Review Your Bid</h3>
          <p className="font-semibold text-slate-950">{listingTitle(listing, { capitalized: true })}</p>
          <div><p className="text-sm text-slate-600">Your bid</p><p className="text-3xl font-black tracking-tight tabular-nums text-slate-950">{formatPrice(review.amount)}</p></div>
          <p className="text-sm leading-6 text-slate-700">By confirming, you commit to purchasing this vehicle for your bid amount if you win and the reserve is met. Review the listing and arrange any inspection before bidding.</p>
          {uncertain ? null : !canBid ? (
            <p role="alert" className="text-sm font-semibold text-rose-700">This auction is no longer accepting bids.</p>
          ) : minimumChanged && (
            <p role="alert" className="text-sm font-semibold text-amber-950">The minimum bid changed while you were reviewing. The minimum is now {formatPrice(minimumBid ?? 0)}. Review the updated bid before confirming.</p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row">
            {uncertain ? (
              <UncertainWriteActions noun="Bid" sending={isLoading} sendingLabel="Placing Bid…" onRetry={confirmBid} />
            ) : minimumChanged ? (
              <button type="button" disabled={!canBid || isLoading} className={primaryButton} onClick={() => {
                if (!canBid || minimumBid === null) return;
                const amount = Math.max(review.amount, minimumBid);
                setValue("bidAmount", formatAmount(amount));
                setReview({ amount, minimumBid });
              }}>Review Updated Bid</button>
            ) : (
              <button type="button" disabled={!canBid || isLoading} className={primaryButton} onClick={confirmBid}>{isLoading ? "Placing Bid…" : `Confirm Bid of ${formatPrice(review.amount)}`}</button>
            )}
            <button type="button" disabled={isLoading || uncertain} onClick={closeReview} className="rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:opacity-50">Edit Bid</button>
          </div>
        </section>
      )}
    </div>
  );
}
