"use client";

import { SubmitHandler, useForm, useWatch } from "react-hook-form";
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
  schedule?: {
    scheduleId: string;
    auctionStartsAt: Date | null;
    auctionEndsAt: Date | null;
    startingBid: number | null;
    bidIncrement: number | null;
  };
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

function localTime(date: Date | null) {
  if (!date || !Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

// Reject a DST gap when the browser silently moves the chosen time forward.
function validStart(value: string | undefined, time: Date | null) {
  return time && localTime(time) === value && time.getTime() > Date.now();
}

function duration(start: string | undefined, end: string) {
  if (!start || !end) return null;
  const minutes = (new Date(end).getTime() - new Date(start).getTime()) / 60_000;
  if (!(minutes > 0)) return null;
  const days = Math.floor(minutes / 1440),
    hours = Math.floor(minutes / 60) % 24;
  return [
    days && `${days} day${days === 1 ? "" : "s"}`,
    hours && `${hours} hr`,
    minutes % 60 && `${minutes % 60} min`,
  ]
    .filter(Boolean)
    .join(" ");
}

export default function AuctionStartForm(props: AuctionStartFormProps) {
  const timeZone = useSyncExternalStore(subscribeToTimeZone, getLocalTimeZone, getServerTimeZone);
  // Prefill saved dates only once we know the browser's local time zone.
  if (props.schedule && !timeZone) return <div id="start-auction">Loading auction settings…</div>;
  return <Settings {...props} timeZone={timeZone} />;
}

function Settings({ listingId, schedule, timeZone }: AuctionStartFormProps & { timeZone: string | null }) {
  const [isLoading, setIsLoading] = useState(false);
  const [later, setLater] = useState(Boolean(schedule));
  const [confirmCancel, setConfirmCancel] = useState(false);
  const timeHint = timeZone
    ? `Your local time (${timeZone.replaceAll("_", " ")}).`
    : "Use your device’s local time.";
  const router = useRouter();
  const {
    register,
    control,
    clearErrors,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<AuctionStartFormValues>({
    defaultValues: {
      endTime: localTime(schedule?.auctionEndsAt ?? null),
      startTime: localTime(schedule?.auctionStartsAt ?? null),
      startingBid: schedule?.startingBid ?? undefined,
      bidIncrement: schedule?.bidIncrement ?? undefined,
    },
  });

  const [opens, closes] = useWatch({ control, name: ["startTime", "endTime"] });
  const length = later && duration(opens, closes);
  const action = later
    ? schedule
      ? "Reschedule Auction"
      : "Schedule Auction"
    : schedule
      ? "Start Now"
      : "Start an Auction";

  const cancel = async () => {
    if (!schedule) return;
    setIsLoading(true);
    try {
      await api.delete("/api/auction-start", { listingId, scheduleId: schedule.scheduleId });
      toast.success("Schedule cancelled. Your listing is still approved.");
    } catch (error) {
      toast.error(getApiErrorMessage(error, "Could not cancel the schedule. Please try again."));
    } finally {
      setIsLoading(false);
      setConfirmCancel(false);
      router.refresh();
    }
  };

  const onSubmit: SubmitHandler<AuctionStartFormValues> = ({ startTime, endTime, ...data }) => {
    if (confirmCancel) return;
    const openingTime = later && startTime ? new Date(startTime) : null;
    const closingTime = new Date(endTime);
    if (later && !validStart(startTime, openingTime)) {
      setError(
        "startTime",
        { message: "Choose a valid future start time in your time zone." },
        { shouldFocus: true },
      );
      return;
    }
    if (openingTime && closingTime <= openingTime) {
      setError("endTime", { message: "Choose an end time after the start time." }, { shouldFocus: true });
      return;
    }
    if (localTime(closingTime) !== endTime) {
      setError("endTime", { message: "Choose a valid closing time in your time zone." }, { shouldFocus: true });
      return;
    }
    setIsLoading(true);
    api
      .post("/api/auction-start", {
        ...data,
        endTime: closingTime.toISOString(),
        listingId,
        ...(openingTime && { startTime: openingTime.toISOString() }),
        ...(schedule && { scheduleId: schedule.scheduleId }),
      })
      .then(() =>
        toast.success(
          openingTime
            ? "Auction scheduled. Bidding will open automatically."
            : "Auction started. Bidding is now open.",
        ),
      )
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
      <fieldset disabled={isLoading}>
        <legend className="mb-2 text-sm font-semibold text-slate-950">When should bidding open?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {[false, true].map((scheduled) => (
            <label
              key={String(scheduled)}
              className={`flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 text-sm font-semibold ${later === scheduled ? "border-amber-500 bg-amber-50" : "border-slate-300"}`}
            >
              <input
                type="radio"
                name="opening"
                checked={later === scheduled}
                onChange={() => {
                  setLater(scheduled);
                  clearErrors(["startTime", "endTime"]);
                  setConfirmCancel(false);
                }}
                className="text-slate-950 focus:ring-amber-500"
              />
              {scheduled ? "Schedule for Later" : "Start Immediately"}
            </label>
          ))}
        </div>
      </fieldset>
      <div className={later ? "grid gap-5 sm:grid-cols-2" : ""}>
        {later && (
          <AuctionStartInput
            field={register("startTime", { required: "Choose a start date and time." })}
            error={errors.startTime}
            label="Start Time"
            hint={timeHint}
            disabled={isLoading}
          />
        )}
        <AuctionStartInput
          field={register("endTime", { required: "Choose a closing date and time." })}
          error={errors.endTime}
          label="End Time"
          hint={timeHint}
          disabled={isLoading}
        />
      </div>
      {length && (
        <p className="text-sm text-slate-700">
          Auction duration <strong>{length}</strong>
        </p>
      )}
      {confirmCancel ? (
        <div className="space-y-3 rounded-xl bg-amber-50 p-4 text-sm">
          <p>Cancel this schedule? Your listing will stay approved. Bidding won’t open automatically.</p>
          <div className="flex flex-wrap gap-4 font-bold">
            <button
              type="button"
              disabled={isLoading}
              onClick={cancel}
              className="rounded-lg bg-slate-950 px-4 py-3 text-white"
            >
              Confirm Cancellation
            </button>
            <button type="button" disabled={isLoading} onClick={() => setConfirmCancel(false)}>
              Keep Schedule
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm leading-5 text-slate-600">
            {later
              ? "Bidding opens automatically. You can change or cancel the schedule before it starts."
              : "Bidding opens immediately. You can’t end the auction early."}
          </p>
          {schedule && (
            <button
              type="button"
              disabled={isLoading}
              onClick={() => setConfirmCancel(true)}
              className="shrink-0 py-3 text-sm font-semibold text-slate-700 underline"
            >
              Cancel Schedule
            </button>
          )}
          <button
            type="submit"
            disabled={isLoading}
            className="shrink-0 rounded-lg bg-amber-400 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:cursor-wait disabled:opacity-50"
          >
            {isLoading ? "Saving…" : action}
          </button>
        </div>
      )}
    </form>
  );
}
