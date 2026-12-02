import type { CompletionStep } from "@/domain/listing/transaction-completion";
import { getNativeRepositories } from "@/server/platform/native-repositories";

// A Sold transaction's checklist. Only its buyer and seller can see or
// change it; anyone else is refused as if it did not exist.

type Checklist = NonNullable<Awaited<ReturnType<ReturnType<typeof getNativeRepositories>["completion"]["find"]>>>;
export type CompletionOutcome = { ok: true; checklist: Checklist } | { ok: false; reason: "not-found" };

const outcome = (checklist: Checklist | null): CompletionOutcome =>
  checklist ? { ok: true, checklist } : { ok: false, reason: "not-found" };

/** Reads the checklist as this participant sees it. */
export async function getCompletion(listingId: string, userId: string): Promise<CompletionOutcome> {
  return outcome(await getNativeRepositories().completion.find(listingId, userId));
}

/** Records this participant's confirmation of one step, or withdraws it. */
export async function confirmCompletion(listingId: string, userId: string, { step, completed }: { step: CompletionStep; completed: boolean }): Promise<CompletionOutcome> {
  return outcome(await getNativeRepositories().completion.confirm(listingId, userId, step, completed, new Date()));
}
