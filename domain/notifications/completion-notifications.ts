import { confirmationContent, reminderContent } from "./completion-email";
import {
  transactionHref,
  type CompletionStep,
  type TransactionCompletion,
  type TransactionRole,
} from "@/domain/listing/transaction-completion";
import type { Listing } from "@/domain/types/database";
import { emailedAs, type NotificationDraft } from "./notifications";

type Sale = Pick<Listing, "id" | "year" | "make" | "model" | "userId"> & { highestBidderId: string };

function checklistLink(sale: Sale, role: TransactionRole, createdAt: Date) {
  return {
    userId: role === "buyer" ? sale.highestBidderId : sale.userId,
    ...emailedAs("completion", sale),
    href: transactionHref(sale.id),
    actionLabel: "View Checklist",
    createdAt,
  };
}

export function confirmationNotification(
  sale: Sale, actor: TransactionRole, step: CompletionStep, confirmedAt: Date,
): NotificationDraft {
  return {
    ...checklistLink(sale, actor === "buyer" ? "seller" : "buyer", confirmedAt),
    ...confirmationContent(sale, actor, step, confirmedAt),
    tone: "success",
  };
}

export function completionReminders(
  sale: Sale, completion: TransactionCompletion, dueAt: Date, createdAt: Date,
): NotificationDraft[] {
  const reminders: NotificationDraft[] = [];
  for (const role of ["buyer", "seller"] as const) {
    const content = reminderContent(sale, role, completion, dueAt);
    if (!content) continue;
    reminders.push({
      ...checklistLink(sale, role, createdAt),
      ...content,
      tone: "warning",
    });
  }
  return reminders;
}
