import { transactionAccess } from "@/domain/listing/listing-capabilities";
import { listingTitle } from "@/domain/listing/listing-display";
import {
  completionFields,
  completionSteps,
  transactionCompletion,
  transactionHref,
  type CompletionStep,
  type TransactionCompletion,
  type TransactionRole,
} from "@/domain/listing/transaction-completion";
import type { Listing } from "@/domain/types/database";
import { buildNotificationEmail } from "./notification-email";
import type { EmailedListing, EmailAttempt, NotificationEmailPolicy } from "./notifications";

type Vehicle = Pick<Listing, "id" | "year" | "make" | "model">;

export function confirmationContent(
  sale: Vehicle, actor: TransactionRole, step: CompletionStep, confirmedAt: Date,
) {
  return {
    eventKey: `completion:${sale.id}:${actor}:${step}:${confirmedAt.getTime()}`,
    title: `The ${actor} confirmed ${step}`,
    message: `Review the shared checklist for the ${listingTitle(sale)}.`,
  };
}

export function reminderContent(
  sale: Vehicle, role: TransactionRole, completion: TransactionCompletion, dueAt: Date,
) {
  const missing = completionSteps.filter(({ id }) => !completion[id][role]).map(({ id }) => id);
  if (!missing.length) return null;
  const steps = new Intl.ListFormat("en").format(missing);
  return {
    eventKey: `completion-reminder:${sale.id}:${dueAt.getTime()}`,
    title: "Your handoff checklist is still open",
    message: `Review ${steps} for the ${listingTitle(sale)}. Only confirm steps you’ve completed.`,
  };
}

// Rebuild only events the current checklist still supports. A withdrawal or a
// later confirmation invalidates the old timestamp, even on an outbox retry.
function currentContent(listing: EmailedListing, { userId, eventKey, read }: EmailAttempt) {
  const access = transactionAccess(listing, userId);
  if (read || !access?.canRead) return null;
  const actor = access.role === "buyer" ? "seller" : "buyer";
  for (const { id } of completionSteps) {
    const confirmedAt = listing[completionFields[id][actor]];
    if (!confirmedAt) continue;
    const content = confirmationContent(listing, actor, id, confirmedAt);
    if (content.eventKey === eventKey) return content;
  }
  if (!access.canComplete || !listing.completionReminderClaimedFor) return null;
  const reminder = reminderContent(listing, access.role, transactionCompletion(listing), listing.completionReminderClaimedFor);
  return reminder?.eventKey === eventKey ? reminder : null;
}

export const completionEmail = {
  kind: "completion",
  preference: "completionEmailsEnabled",
  namespace: "completion",
  isRelevant: (listing, attempt) => currentContent(listing, attempt) !== null,
  email(listing, delivery, attempt) {
    const content = currentContent(listing, attempt);
    if (!content) throw new Error("A completion email requires a current checklist event");
    return buildNotificationEmail({
      ...delivery,
      title: content.title,
      message: content.message,
      vehicle: listingTitle(listing),
      actionLabel: "View Checklist",
      href: `/signin?callbackUrl=${encodeURIComponent(transactionHref(listing.id))}`,
      reason: "you opted in to handoff updates for your purchases and sales",
      preference: "handoff",
    });
  },
} as const satisfies NotificationEmailPolicy;
