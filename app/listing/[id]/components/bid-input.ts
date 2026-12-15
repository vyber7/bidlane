import { formatAmount } from "@/domain/utils/format";

// React Hook Form retains registration options across updates. Disable native
// conversion explicitly so it can't turn "1,000" into NaN before parsing.
export const bidAmountConversion = { valueAsNumber: false, setValueAs: parseBidAmount } as const;

export function parseBidAmount(text: string | number) {
  // Reattaching an input can pass the previously parsed value back in.
  if (typeof text === "number") return text;
  return /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text) ? Number(text.replaceAll(",", "")) : NaN;
}

export function formatBidInput(input: HTMLInputElement, event: InputEvent) {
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
