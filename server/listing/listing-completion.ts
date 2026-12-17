import { completionReminders, confirmationNotification } from "@/domain/notifications/completion-notifications";
import { publishNotificationChanges, saveNotifications } from "@/server/notifications/notifications";
import { queueReminderBatch } from "@/server/notifications/reminder-batch";
import { runCommandTransaction, type Busy } from "@/server/platform/command-transaction";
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
export async function confirmCompletion(listingId: string, userId: string, { step, completed }: { step: CompletionStep; completed: boolean }): Promise<CompletionOutcome | Busy | { ok: false; reason: "failed" }> {
  const now = new Date();
  const result = await runCommandTransaction(async tx => {
    const change = await tx.completion.confirm(listingId, userId, step, completed, now);
    if (!change) return { ok: false, reason: "not-found" } as const;
    if (change === "failed") return { ok: false, reason: "failed" } as const;
    const { checklist, confirmedSale } = change;
    const users = confirmedSale
      ? await saveNotifications(tx, [confirmationNotification(confirmedSale, checklist.role, step, now)])
      : [];
    return { ok: true, checklist, users } as const;
  }, {
    afterCommit: ({ users }) => publishNotificationChanges(users),
  });
  return result.ok ? { ok: true, checklist: result.checklist } : result;
}

export async function queueCompletionReminders(now = new Date(), batchSize = 100) {
  return queueReminderBatch({
    batchSize,
    candidates: limit => getNativeRepositories().completion.reminderCandidates(now, limit),
    async claim(tx, id) {
      const reminder = await tx.completion.claimReminder(id, now);
      return reminder && completionReminders(reminder.sale, reminder.completion, reminder.dueAt, now);
    },
    failureEvent: "transaction.reminder_failed",
  });
}
