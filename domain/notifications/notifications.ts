import type { Listing } from "@/domain/types/database";
import type { AccountNotification, NotificationKind } from "@/domain/types/account";
import { soldAuction, transactionHref } from "@/domain/listing/transaction-completion";
import { transactionAccess } from "@/domain/listing/listing-capabilities";
import type { ListingField } from "@/domain/listing/listing-codec";
import { auctionPhase } from "@/domain/auction/auction-lifecycle";
import { listingTitle } from "@/domain/listing/listing-display";
import { buildOutbidEmail, type NotificationEmail } from "@/domain/notifications/outbid-email";
import type { EmailDelivery } from "@/domain/email/email-outbox";

type Vehicle = Pick<Listing, "id" | "year" | "make" | "model" | "userId">;
export type NotificationDraft = Omit<
  AccountNotification,
  "id" | "createdAt" | "readAt"
> & {
  userId: string;
  eventKey: string;
  createdAt: Date;
  /** Makes the Notification emailable. Only `emailedAs` makes one, so a builder always names its email policy. */
  emailListingId?: EmailListingId;
};

export function outbidNotifications(
  listing: Vehicle & Pick<Listing, "highestBidderId">,
  bid: { id: string; userId: string; createdAt: Date },
): NotificationDraft[] {
  if (!listing.highestBidderId || listing.highestBidderId === bid.userId)
    return [];
  return [
    {
      userId: listing.highestBidderId,
      eventKey: `outbid:${bid.id}`,
      ...emailedAs("outbid", listing),
      title: "You’ve been outbid",
      message: `Another bidder has taken the lead on the ${listingTitle(listing)}. There’s still time to bid again.`,
      href: `/listing/${listing.id}#bids`,
      actionLabel: "Bid again",
      tone: "warning",
      createdAt: bid.createdAt,
    },
  ];
}

export function auctionResultNotifications(
  listing: Vehicle & Pick<Listing, "highestBidderId" | "biddersIds">,
  result: "SOLD" | "RESERVE_NOT_MET",
  createdAt: Date,
): NotificationDraft[] {
  const sold = result === "SOLD";
  const transaction = { ...listing, status: soldAuction.status, result };
  const sellerCanComplete = transactionAccess(transaction, listing.userId)?.canComplete;
  const completionHref = transactionHref(listing.id);
  const base = {
    eventKey: `auction-ended:${listing.id}`,
    kind: "auction" as const,
    createdAt,
    href: `/listing/${listing.id}`,
  };
  const notifications: NotificationDraft[] = [
    {
      ...base,
      userId: listing.userId,
      title: sold ? "Your vehicle sold" : "Your auction ended",
      message: sellerCanComplete
        ? `The ${listingTitle(listing)} has sold. Contact the buyer to arrange the next steps.`
        : sold ? `The ${listingTitle(listing)} has sold.`
        : `The auction for your ${listingTitle(listing)} closed without a sale.`,
      href: sellerCanComplete ? completionHref : base.href,
      actionLabel: sellerCanComplete ? "Contact buyer" : "View result",
      tone: sold ? "success" : "neutral",
    },
  ];
  const bidders = new Set([
    ...listing.biddersIds,
    ...(listing.highestBidderId ? [listing.highestBidderId] : []),
  ]);
  bidders.delete(listing.userId);
  for (const userId of bidders) {
    const won = transactionAccess(transaction, userId)?.role === "buyer";
    notifications.push({
      ...base,
      userId,
      title: won ? "You won the auction" : "Auction ended",
      message: won
        ? `Your bid won the ${listingTitle(listing)}. Contact the seller to arrange the next steps.`
        : `The auction for the ${listingTitle(listing)} has ended${sold ? "." : " without a sale."}`,
      href: won ? completionHref : base.href,
      actionLabel: won ? "Contact seller" : "View result",
      tone: won ? "success" : "neutral",
    });
  }
  return notifications;
}

export function auctionLiveNotifications(
  listing: Vehicle & Pick<Listing, "watchersIds">,
  createdAt: Date,
): NotificationDraft[] {
  return [...new Set(listing.watchersIds)]
    .filter((id) => id !== listing.userId)
    .map((userId) => ({
      userId,
      eventKey: `auction-live:${listing.id}`,
      kind: "auction",
      title: "A watched auction is live",
      message: `Bidding is open on the ${listingTitle(listing)}.`,
      createdAt,
      href: `/listing/${listing.id}`,
      actionLabel: "View auction",
      tone: "neutral",
    }));
}

export function endingSoonNotifications(
  listing: Vehicle & Pick<Listing, "watchersIds" | "biddersIds" | "highestBidderId">,
  createdAt: Date,
): NotificationDraft[] {
  return [...new Set([...listing.watchersIds, ...listing.biddersIds,
    ...(listing.highestBidderId ? [listing.highestBidderId] : [])])]
    .filter((id) => id !== listing.userId)
    .map((userId) => ({
      userId,
      eventKey: `ending-soon:${listing.id}`,
      ...emailedAs("endingSoon", listing),
      title: "Auction ending soon",
      message: `The ${listingTitle(listing)} is in its final hour. Check the latest bid and time remaining.`,
      createdAt,
      href: `/listing/${listing.id}#bids`,
      actionLabel: "View auction",
      tone: "warning",
    }));
}

export function commentNotifications(
  listing: Vehicle,
  comment: {
    id: string;
    body: string | null;
    createdAt: Date;
    user: { name: string | null } | null;
  },
  authorId: string,
): NotificationDraft[] {
  if (listing.userId === authorId) return [];
  return [
    {
      userId: listing.userId,
      eventKey: `comment:${comment.id}`,
      kind: "comment",
      title: "New comment on your listing",
      message: `${comment.user?.name || "A buyer"} commented on your ${listingTitle(listing)}${comment.body ? `: “${comment.body.slice(0, 100)}${comment.body.length > 100 ? "…" : ""}”` : "."}`,
      createdAt: comment.createdAt,
      href: `/listing/${listing.id}#comments`,
      actionLabel: "View comment",
      tone: "neutral",
    },
  ];
}

// Email policies. A builder makes its Notification emailable with `emailedAs`,
// naming its policy, which sets the kind and Listing that delivery looks the
// policy up by. To add an emailable kind, add its policy to
// `emailedNotifications` and name it in the builder. Other Notifications may
// share the kind, but only one policy may own it.

/** What an email policy reads about the Listing behind a Notification. */
export const emailedListingFields = [
  "year",
  "make",
  "model",
  "status",
  "result",
  "auctionStartsAt",
  "auctionEndsAt",
  "startingBid",
  "currentBid",
  "bidIncrement",
  "highestBidderId",
] as const satisfies readonly ListingField[];
export type EmailedListing = Pick<Listing, "id" | (typeof emailedListingFields)[number]>;

/** The user preference flags that allow a kind's emails. */
export type EmailPreference = "outbidEmailsEnabled" | "endingSoonEmailsEnabled";

/** The delivery attempt an email's relevance is judged for. */
export interface EmailAttempt {
  userId: string;
  /** The recipient has read the Notification. */
  read: boolean;
  /** The content is frozen: the provider may already have accepted this email. */
  retry: boolean;
}

export interface NotificationEmailPolicy {
  /** The Notification kind that owns this policy. */
  kind: NotificationKind;
  /** The user preference that allows this email. */
  preference: EmailPreference;
  /** Prefixes the provider idempotency key, so kinds never share keys. */
  namespace: string;
  /** Whether the email is still worth sending to this recipient now. Asked on every attempt. */
  isRelevant(listing: EmailedListing, attempt: EmailAttempt, now: Date): boolean;
  /** The email for this recipient. */
  email(
    listing: EmailedListing,
    delivery: EmailDelivery & { to: string },
  ): NotificationEmail;
}

const isOpen = (listing: EmailedListing, now: Date) =>
  auctionPhase(listing, now.getTime()).phase === "open";

const auctionEmail = (endingSoon: boolean): NotificationEmailPolicy["email"] =>
  (listing, delivery) =>
    buildOutbidEmail({ ...delivery, vehicle: listingTitle(listing), listingId: listing.id, endingSoon });

/** Goes with `outbidNotifications`. */
const outbidEmail = {
  kind: "bid",
  preference: "outbidEmailsEnabled",
  namespace: "outbid",
  isRelevant: (listing, { userId, read, retry }, now) =>
    isOpen(listing, now) && (retry || (!read && listing.highestBidderId !== userId)),
  email: auctionEmail(false),
} as const satisfies NotificationEmailPolicy;

/** Goes with `endingSoonNotifications`, which alone decides the audience. */
const endingSoonEmail = {
  kind: "auction",
  preference: "endingSoonEmailsEnabled",
  namespace: "ending-soon",
  isRelevant: (listing, { read }, now) => isOpen(listing, now) && !read,
  email: auctionEmail(true),
} as const satisfies NotificationEmailPolicy;

const emailedNotifications = { outbid: outbidEmail, endingSoon: endingSoonEmail };

declare const emailable: unique symbol;
/** A Listing id that makes a Notification emailable under its kind's policy. */
export type EmailListingId = string & { [emailable]: true };

/** The kind and Listing that make a Notification emailable under the named policy. */
export function emailedAs(name: keyof typeof emailedNotifications, listing: { id: string }) {
  return { kind: emailedNotifications[name].kind, emailListingId: listing.id as EmailListingId };
}

/** Indexes email policies by kind. Throws when two share one, since delivery could not tell them apart. */
export function policiesByKind(policies: readonly NotificationEmailPolicy[]) {
  const byKind = new Map<NotificationKind, NotificationEmailPolicy>();
  for (const policy of policies) {
    if (byKind.has(policy.kind)) throw new Error(`Two email policies share the Notification kind "${policy.kind}"`);
    byKind.set(policy.kind, policy);
  }
  return byKind;
}

const emailPolicies = policiesByKind(Object.values(emailedNotifications));

/** The email policy a Notification kind owns, or null when it is never emailed. */
export function emailPolicy(kind: NotificationKind | null): NotificationEmailPolicy | null {
  return (kind && emailPolicies.get(kind)) ?? null;
}

/** What the Notification email kind reads about one Notification on each delivery attempt. */
export interface EmailedNotification {
  userId: string;
  kind: NotificationKind | null;
  /** The recipient has read the Notification. */
  read: boolean;
  /** The exact email saved before the first send, or null before then. */
  savedEmail: NotificationEmail | null;
  /** The recipient as they are now, or null when their account is gone. */
  recipient: ({ email: string | null } & Record<EmailPreference, boolean>) | null;
}

/** Why a Notification email was not sent. */
export type NotificationSkipReason =
  | "not_emailable"
  | "email_disabled_or_missing"
  | "recipient_changed"
  | "alert_no_longer_relevant";

export type NotificationEmailVerdict =
  | { send: false; reason: NotificationSkipReason }
  | { send: true; namespace: string; email: NotificationEmail };

/**
 * Whether a Notification email is still worth sending now, and the email to
 * send. Asked on every attempt. A retry sends the saved email unchanged, since
 * the provider may already have accepted it, but its preference, recipient and
 * relevance are still checked.
 */
export function notificationEmailVerdict(
  notification: EmailedNotification,
  listing: EmailedListing | null,
  delivery: EmailDelivery,
  now: Date,
): NotificationEmailVerdict {
  const policy = emailPolicy(notification.kind);
  if (!policy) return { send: false, reason: "not_emailable" };
  const { recipient, savedEmail } = notification;
  if (!recipient?.email || recipient[policy.preference] === false)
    return { send: false, reason: "email_disabled_or_missing" };
  if (savedEmail && savedEmail.to[0] !== recipient.email) return { send: false, reason: "recipient_changed" };
  const attempt = { userId: notification.userId, read: notification.read, retry: savedEmail !== null };
  if (!listing || !policy.isRelevant(listing, attempt, now)) return { send: false, reason: "alert_no_longer_relevant" };
  return {
    send: true,
    namespace: policy.namespace,
    email: savedEmail ?? policy.email(listing, { ...delivery, to: recipient.email }),
  };
}
