import { listingTitle } from "@/domain/listing/listing-display";
import {
  completionSteps,
  transactionHref,
  type CompletionStep,
  type TransactionCompletion,
  type TransactionRole,
} from "@/domain/listing/transaction-completion";
import type { Listing } from "@/domain/types/database";
import type { NotificationDraft } from "./notifications";

type Sale = Pick<Listing, "id" | "year" | "make" | "model" | "userId"> & { highestBidderId: string };

function checklistLink(sale: Sale, role: TransactionRole, createdAt: Date) {
  return {
    userId: role === "buyer" ? sale.highestBidderId : sale.userId,
    kind: "completion" as const,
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
    eventKey: `completion:${sale.id}:${actor}:${step}:${confirmedAt.getTime()}`,
    title: `The ${actor} confirmed ${step}`,
    message: `Review the shared checklist for the ${listingTitle(sale)}.`,
    tone: "success",
  };
}

export function completionReminders(
  sale: Sale, completion: TransactionCompletion, dueAt: Date, createdAt: Date,
): NotificationDraft[] {
  const reminders: NotificationDraft[] = [];
  for (const role of ["buyer", "seller"] as const) {
    const missing = completionSteps.filter(({ id }) => !completion[id][role]).map(({ id }) => id);
    if (!missing.length) continue;
    const steps = new Intl.ListFormat("en").format(missing);
    reminders.push({
      ...checklistLink(sale, role, createdAt),
      eventKey: `completion-reminder:${sale.id}:${dueAt.getTime()}`,
      title: "Your handoff checklist is still open",
      message: `Review ${steps} for the ${listingTitle(sale)}. Only confirm steps you’ve completed.`,
      tone: "warning",
    });
  }
  return reminders;
}
