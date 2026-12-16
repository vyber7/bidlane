import clsx from "clsx";
import type { UseFormRegisterReturn } from "react-hook-form";
import type { AuctionStartFormValues, BidFormValues } from "@/domain/types/forms";
import { formatBidInput } from "./bid-input";

interface AuctionInputProps {
  field: UseFormRegisterReturn<keyof AuctionStartFormValues | keyof BidFormValues>;
  placeholder?: string;
  disabled: boolean;
  invalid: boolean;
  describedBy?: string;
}

export default function AuctionInput({ field, placeholder, disabled, invalid, describedBy }: AuctionInputProps) {
  const id = field.name;
  const isAmount = id !== "endTime" && id !== "startTime";

  return (
    <div className="relative min-w-0 sm:flex-1">
      {isAmount && (
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-semibold text-slate-500">
          $
        </span>
      )}
      <input
        {...field}
        id={id}
        type={isAmount ? "text" : "datetime-local"}
        inputMode={isAmount ? "numeric" : undefined}
        onChange={(event) => {
          if (isAmount) formatBidInput(event.currentTarget, event.nativeEvent as InputEvent);
          void field.onChange(event);
        }}
        autoComplete="off"
        required
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        className={clsx(
          "block h-12 w-full min-w-0 rounded-lg border border-slate-300 bg-white pr-3 text-base font-semibold tabular-nums text-slate-950 placeholder:font-normal placeholder:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 aria-[invalid=true]:border-rose-600",
          // The native date/time prompt ignores ::placeholder. It stays invalid until filled.
          isAmount ? "pl-8" : "pl-3 invalid:font-normal invalid:text-slate-500",
        )}
      />
    </div>
  );
}
