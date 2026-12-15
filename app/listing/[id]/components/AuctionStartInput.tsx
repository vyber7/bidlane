import type { FieldError, UseFormRegisterReturn } from "react-hook-form";
import type { AuctionStartFormValues } from "@/domain/types/forms";
import AuctionInput from "./AuctionInput";

interface AuctionStartInputProps {
  field: UseFormRegisterReturn<keyof AuctionStartFormValues>;
  error?: FieldError;
  label: string;
  hint: string;
  placeholder?: string;
  disabled: boolean;
}

export default function AuctionStartInput({
  field,
  error,
  label,
  hint,
  placeholder,
  disabled,
}: AuctionStartInputProps) {
  const id = field.name;

  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-2 block text-sm font-semibold text-slate-950">
        {label}
      </label>
      <AuctionInput
        field={field}
        placeholder={placeholder}
        disabled={disabled}
        invalid={!!error}
        describedBy={error ? `${id}-hint ${id}-error` : `${id}-hint`}
      />
      <p id={`${id}-hint`} className="mt-1.5 text-xs leading-5 text-slate-600">{hint}</p>
      {error && <p id={`${id}-error`} role="alert" className="mt-1 text-sm text-rose-700">{error.message}</p>}
    </div>
  );
}
