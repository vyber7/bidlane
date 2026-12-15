"use client";

import { SubmitHandler, useForm } from "react-hook-form";
import AuctionStartInput from "./AuctionStartInput";
import { bidAmountConversion } from "./bid-input";
import { api, getApiErrorMessage } from "@/app/hooks/api-client";
import { toast } from "react-hot-toast";
import { useState, useSyncExternalStore } from "react";
import { auctionStartRequestSchema } from "@/domain/schemas/auction";
import { MAX_INTEGER } from "@/domain/schemas/common";
import { formatPrice } from "@/domain/utils/format";
import { useRouter } from "next/navigation";
import { logger } from "@/server/platform/logger";
import type { AuctionStartFormValues } from "@/domain/types/forms";

interface AuctionStartFormProps {
  listingId: string;
}

const subscribeToTimeZone = () => () => {};
const getLocalTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const getServerTimeZone = () => null;

// A direct link can arrive before the listing has streamed in and the browser can find the form.
function revealAuctionSettings(form: HTMLFormElement | null) {
  if (form && window.location.hash === `#${form.id}` && window.scrollY === 0) {
    form.scrollIntoView({ behavior: "instant" });
  }
}

function validateAmount(field: "startingBid" | "bidIncrement", amount: number) {
  if (auctionStartRequestSchema.shape[field].safeParse(amount).success) return true;
  if (amount > MAX_INTEGER) return `Enter no more than ${formatPrice(MAX_INTEGER)}.`;
  return field === "startingBid"
    ? "Enter a whole dollar amount of $0 or more."
    : "Enter a whole dollar amount of $1 or more.";
}

const AuctionStartForm: React.FC<AuctionStartFormProps> = ({ listingId }) => {
  const [isLoading, setIsLoading] = useState(false);
  const timeZone = useSyncExternalStore(subscribeToTimeZone, getLocalTimeZone, getServerTimeZone);
  const router = useRouter();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<AuctionStartFormValues>({
    defaultValues: {
      endTime: "",
    },
  });

  const onSubmit: SubmitHandler<AuctionStartFormValues> = ({ endTime, ...data }) => {
    const closingTime = new Date(endTime);
    const localTime = new Date(closingTime.getTime() - closingTime.getTimezoneOffset() * 60_000);
    if (!Number.isFinite(localTime.getTime()) || localTime.toISOString().slice(0, 16) !== endTime) {
      setError("endTime", { message: "Choose a valid closing time in your time zone." }, { shouldFocus: true });
      return;
    }
    setIsLoading(true);
    api
      .post("/api/auction-start", { ...data, endTime: closingTime.toISOString(), listingId })
      .then(() => toast.success("Auction started. Bidding is now open."))
      .catch((error: unknown) => {
        logger.error("auction.start_client_failed", error, { listingId });
        toast.error(getApiErrorMessage(error, "The auction could not be started. Please try again."));
      })
      .finally(() => {
        setIsLoading(false);
        router.refresh();
      });
  };

  return (
    <form
      id="start-auction"
      ref={revealAuctionSettings}
      aria-labelledby="start-auction-title"
      noValidate
      onSubmit={handleSubmit(onSubmit)}
      className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8"
    >
      <h2 id="start-auction-title" className="text-2xl font-bold tracking-tight text-slate-950">
        Auction Settings
      </h2>
      <div className="grid gap-5 sm:grid-cols-2">
        <AuctionStartInput
          field={register("startingBid", {
            required: "Enter a starting bid.",
            ...bidAmountConversion,
            validate: (value) => validateAmount("startingBid", value),
          })}
          error={errors.startingBid}
          label="Starting Bid"
          placeholder="1,000"
          hint="Minimum opening bid in dollars."
          disabled={isLoading}
        />
        <AuctionStartInput
          field={register("bidIncrement", {
            required: "Enter a bid increment.",
            ...bidAmountConversion,
            validate: (value) => validateAmount("bidIncrement", value),
          })}
          error={errors.bidIncrement}
          label="Bid Increment"
          placeholder="500"
          hint="Minimum increase per bid in dollars."
          disabled={isLoading}
        />
      </div>
      <AuctionStartInput
        field={register("endTime", { required: "Choose a closing date and time." })}
        error={errors.endTime}
        label="End Time"
        hint={timeZone ? `Your local time (${timeZone.replaceAll("_", " ")}).` : "Use your device’s local time."}
        disabled={isLoading}
      />
      <div className="flex flex-col gap-4 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm leading-5 text-slate-600">
          Bidding opens immediately. You can’t end the auction early.
        </p>
        <button
          type="submit"
          disabled={isLoading}
          className="shrink-0 rounded-lg bg-amber-400 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:cursor-wait disabled:opacity-50"
        >
          {isLoading ? "Starting Auction…" : "Start an Auction"}
        </button>
      </div>
    </form>
  );
};

export default AuctionStartForm;
