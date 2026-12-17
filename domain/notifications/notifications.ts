import { matchesSearch, searchableText, type SavedSearch } from "@/domain/auction/saved-search";
import { isPublicListing } from "@/domain/listing/listing-review-rules";
import { reportAnchor } from "@/domain/listing/problem-report";
import type { Listing } from "@/domain/types/database";
import type { AccountNotification, NotificationKind } from "@/domain/types/account";
import { completionEmail } from "./completion-email";
import { completionFields, soldAuction, transactionHref } from "@/domain/listing/transaction-completion";
import { transactionAccess } from "@/domain/listing/listing-capabilities";
import type { ListingField, ReviewStatus } from "@/domain/listing/listing-codec";
import { auctionGroup, auctionPhase, type AuctionResult } from "@/domain/auction/auction-lifecycle";
import { formatPrice } from "@/domain/utils/format";
import { listingTitle } from "@/domain/listing/listing-display";
import { buildNotificationEmail, buildOutbidEmail, type NotificationEmail } from "@/domain/notifications/notification-email";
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

type ReviewDecision = Exclude<ReviewStatus, "PENDING">;

// Event keys are scoped to the recipient. Keep private report text in Purchases & Sales.
export function resolutionNotification(
  report: { reporterId: string; listingId: string; number: number; vehicle: string },
  createdAt: Date,
): NotificationDraft {
  return {
    userId: report.reporterId,
    eventKey: `report-resolved:${report.listingId}:${report.number}`,
    kind: "report",
    title: "Your problem report was resolved",
    message: `Read BidLane’s response about the ${report.vehicle} in Purchases & Sales.`,
    href: `/account/shipments#${reportAnchor(report.listingId, report.number)}`,
    actionLabel: "View Resolution",
    tone: "neutral",
    createdAt,
  };
}

// In-app only. Both participants see the same Handoff details.
export function handoffFailureNotification(
  userId: string, listingId: string, vehicle: string, createdAt: Date,
): NotificationDraft {
  return {
    userId, createdAt, kind: "completion", eventKey: `handoff-failed:${listingId}`,
    title: "Failed handoff",
    message: `The handoff for the ${vehicle} has permanently ended. The checklist is now read-only.`,
    href: transactionHref(listingId), actionLabel: "View Handoff", tone: "neutral",
  };
}

// The same decision can recur after a Correction. Only its own revision may be emailed.
const reviewEventKey = (id: string, revision: number, decision: ReviewDecision) =>
  `listing-review:${id}:${revision}:${decision}`;

// Keep the reviewer's private note on the Listing, out of emails and inbox history.
function reviewContent(listing: Vehicle, decision: ReviewDecision) {
  const vehicle = listingTitle(listing);
  return decision === "APPROVED" ? {
    title: "Your listing was approved",
    message: `Your ${vehicle} is public. Set the starting bid, bid increment, and end time to open bidding.`,
    href: `/listing/${listing.id}#start-auction`,
    actionLabel: "Start Auction",
  } : {
    title: "Changes requested",
    message: `Read the reviewer’s feedback on your ${vehicle}, then update your listing and submit it for review.`,
    href: `/listing/${listing.id}#listing-review`,
    actionLabel: "View Feedback",
  };
}

export function reviewNotifications(
  listing: Vehicle,
  decision: ReviewDecision,
  revision: number,
  createdAt: Date,
): NotificationDraft[] {
  return [{
    userId: listing.userId,
    eventKey: reviewEventKey(listing.id, revision, decision),
    ...emailedAs("review", listing),
    ...reviewContent(listing, decision),
    tone: decision === "APPROVED" ? "success" : "warning",
    createdAt,
  }];
}

const searchEventKey = (listingId: string) => `saved-search:${listingId}`;

export function searchNotification(listing: Vehicle, userId: string, email: boolean, createdAt: Date): NotificationDraft {
  return {
    userId,
    eventKey: searchEventKey(listing.id),
    ...(email ? emailedAs("search", listing) : { kind: "search" as const }),
    title: "New saved search match",
    message: `The ${listingTitle(listing)} matches your saved search. Watch it to follow the auction.`,
    href: `/listing/${listing.id}`,
    actionLabel: "View Listing",
    tone: "neutral",
    createdAt,
  };
}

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

const resultEventKey = (id: string) => `auction-ended:${id}`;

export function auctionResultNotifications(
  listing: Vehicle & Pick<Listing, "highestBidderId" | "biddersIds">,
  result: AuctionResult,
  createdAt: Date,
): NotificationDraft[] {
  const sold = result === "SOLD";
  const transaction = { ...listing, status: soldAuction.status, result };
  const sellerCanRead = transactionAccess(transaction, listing.userId)?.canRead;
  const completionHref = transactionHref(listing.id);
  const base = {
    eventKey: resultEventKey(listing.id),
    createdAt,
    href: `/listing/${listing.id}`,
  };
  const notifications: NotificationDraft[] = [
    {
      ...base,
      ...emailedAs("result", listing),
      userId: listing.userId,
      title: sold ? "Your vehicle sold" : "Your auction ended",
      message: sellerCanRead
        ? `The ${listingTitle(listing)} has sold. Contact the buyer to arrange the next steps.`
        : sold ? `The ${listingTitle(listing)} has sold.`
        : `The auction for your ${listingTitle(listing)} closed without a sale.`,
      href: sellerCanRead ? completionHref : base.href,
      actionLabel: sellerCanRead ? "Contact buyer" : "View result",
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
      ...(won ? emailedAs("result", listing) : { kind: "auction" as const }),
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

export function scheduleNotification(
  listing: Vehicle,
  scheduleId: string,
  change: "scheduled" | "rescheduled" | "cancelled" | "opened" | "missed",
  createdAt: Date,
): NotificationDraft {
  const title = {
    scheduled: "Your auction is scheduled",
    rescheduled: "Your auction was rescheduled",
    cancelled: "Your auction schedule was cancelled",
    opened: "Your auction is live",
    missed: "Your auction could not open",
  }[change];
  const vehicle = listingTitle(listing);
  const message = change === "opened" ? `Bidding is open on your ${vehicle}.`
    : change === "missed" ? `The bidding window for your ${vehicle} passed. Choose a new start time.`
    : change === "cancelled" ? `Your ${vehicle} will no longer open for bidding automatically.`
    : `View the start time and auction settings for your ${vehicle}.`;
  return {
    userId: listing.userId, eventKey: `schedule:${scheduleId}:${change}`,
    kind: "auction", title, message, createdAt,
    href: `/listing/${listing.id}${change === "opened" || change === "cancelled" ? "" : "#start-auction"}`,
    actionLabel: "View Listing", tone: "neutral",
  };
}

const startingKey = (scheduleId: string) => `starting-soon:${scheduleId}`;

export function startingSoonNotifications(
  listing: Vehicle & Pick<Listing, "watchersIds" | "scheduleId">,
  createdAt: Date,
): NotificationDraft[] {
  const { scheduleId } = listing;
  if (!scheduleId) return [];
  return [...new Set(listing.watchersIds)].filter(id => id !== listing.userId).map(userId => ({
    userId,
    eventKey: startingKey(scheduleId),
    ...emailedAs("start", listing),
    title: "Bidding opens soon",
    message: `Bidding on the ${listingTitle(listing)} starts within the hour. Check the listing for the latest start time.`,
    createdAt,
    href: `/listing/${listing.id}`,
    actionLabel: "View Auction",
    tone: "neutral",
  }));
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
      ...emailedAs("start", listing),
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
  "userId",
  "reviewStatus",
  "reviewRevision",
  "year",
  "make",
  "model",
  "location",
  "description",
  "reservePrice",
  "status",
  "result",
  "scheduleId",
  "watchersIds",
  "auctionStartsAt",
  "auctionEndsAt",
  "startingBid",
  "currentBid",
  "bidIncrement",
  "highestBidderId",
  "handoffFailedAt",
  "completionReminderClaimedFor",
  ...Object.values(completionFields).flatMap(roles => Object.values(roles)),
] as const satisfies readonly ListingField[];
export type EmailedListing = Pick<Listing, "id" | (typeof emailedListingFields)[number]>;

/** The user preference flags that allow a kind's emails. */
export type EmailPreference =
  | "outbidEmailsEnabled"
  | "endingSoonEmailsEnabled"
  | "reviewEmailsEnabled"
  | "auctionStartEmailsEnabled"
  | "auctionResultEmailsEnabled"
  | "savedSearchEmailsEnabled"
  | "completionEmailsEnabled";

/** The delivery attempt an email's relevance is judged for. */
export interface EmailAttempt {
  savedSearches?: SavedSearch[];
  userId: string;
  eventKey: string;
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
    attempt: EmailAttempt,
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

const startEmail = {
  kind: "start",
  preference: "auctionStartEmailsEnabled",
  namespace: "auction-start",
  isRelevant(listing, { userId, eventKey, read }, now) {
    if (read || userId === listing.userId || !listing.watchersIds.includes(userId)) return false;
    if (eventKey === `auction-live:${listing.id}`) return isOpen(listing, now);
    return listing.status === "UPCOMING" && listing.reviewStatus === "APPROVED" &&
      listing.scheduleId !== null && eventKey === startingKey(listing.scheduleId) &&
      listing.auctionStartsAt !== null && listing.auctionStartsAt > now;
  },
  email(listing, delivery) {
    const vehicle = listingTitle(listing);
    const live = listing.status === "LIVE";
    return buildNotificationEmail({
      ...delivery, vehicle, preference: "auction start", reason: "you watch this vehicle",
      title: live ? "Bidding is open" : "Bidding opens soon",
      message: live ? `Bidding is open on the ${vehicle}.`
        : `Bidding on the ${vehicle} starts within the hour. Check the listing for your local start time.`,
      href: `/listing/${listing.id}`, actionLabel: "View Auction",
    });
  },
} as const satisfies NotificationEmailPolicy;

const reviewEmail = {
  kind: "review",
  preference: "reviewEmailsEnabled",
  namespace: "listing-review",
  isRelevant: (listing, { userId, eventKey, read }) =>
    !read && !listing.scheduleId && userId === listing.userId && auctionGroup(listing) === "upcoming" &&
    (listing.reviewStatus === "APPROVED" || listing.reviewStatus === "CHANGES_REQUESTED") &&
    listing.reviewRevision !== null &&
    eventKey === reviewEventKey(listing.id, listing.reviewRevision, listing.reviewStatus),
  email(listing, delivery) {
    if (listing.reviewStatus !== "APPROVED" && listing.reviewStatus !== "CHANGES_REQUESTED")
      throw new Error("A review email requires a decision");
    const content = reviewContent(listing, listing.reviewStatus);
    return buildNotificationEmail({
      ...delivery,
      ...content,
      vehicle: listingTitle(listing),
      // Both the feedback and the auction form require the seller's session.
      href: `/signin?callbackUrl=${encodeURIComponent(content.href)}`,
      reason: "you submitted this listing for review",
      preference: "listing review",
    });
  },
} as const satisfies NotificationEmailPolicy;

/** Goes with `auctionResultNotifications`. Only a Sold Auction has a buyer. */
const resultEmail = {
  kind: "result",
  preference: "auctionResultEmailsEnabled",
  namespace: "auction-result",
  isRelevant(listing, { userId, eventKey, read }) {
    if (read || eventKey !== resultEventKey(listing.id) || auctionGroup(listing) !== "results") return false;
    if (listing.result === "RESERVE_NOT_MET") return userId === listing.userId;
    return transactionAccess(listing, userId) !== null;
  },
  email(listing, delivery, { userId }) {
    const vehicle = listingTitle(listing);
    const price = listing.currentBid === null ? null : formatPrice(listing.currentBid);
    const base = { ...delivery, vehicle, preference: "auction result" };
    const listingHref = `/listing/${listing.id}`;
    if (listing.result === "RESERVE_NOT_MET") {
      return buildNotificationEmail({
        ...base,
        title: "Your auction ended",
        message: price
          ? `Your ${vehicle} didn’t sell. The highest bid of ${price} didn’t meet your reserve.`
          : `Your ${vehicle} didn’t sell because the auction received no bids.`,
        href: listingHref,
        actionLabel: "View Result",
        reason: "you listed this vehicle",
      });
    }

    const access = transactionAccess(listing, userId);
    if (!access) throw new Error("A sale email requires a seller or winning buyer");
    const won = access.role === "buyer";
    const result = won
      ? `You won the ${vehicle}${price ? ` with a bid of ${price}` : ""}.`
      : `Your ${vehicle} sold${price ? ` for ${price}` : ""}.`;
    const contact = won ? "seller" : "buyer";
    return buildNotificationEmail({
      ...base,
      title: won ? "You won the auction" : "Your vehicle sold",
      message: access.canComplete
        ? `${result} Contact the ${contact} to arrange payment, paperwork, and pickup.`
        : result,
      href: access.canRead
        ? `/signin?callbackUrl=${encodeURIComponent(transactionHref(listing.id))}`
        : listingHref,
      actionLabel: access.canComplete ? (won ? "Contact Seller" : "Contact Buyer") : access.canRead ? "View Handoff" : "View Result",
      reason: won ? "you won this auction" : "you listed this vehicle",
    });
  },
} as const satisfies NotificationEmailPolicy;

const searchEmail = {
  kind: "search",
  preference: "savedSearchEmailsEnabled",
  namespace: "saved-search",
  isRelevant(listing, { userId, eventKey, read, savedSearches }, now) {
    if (read || userId === listing.userId || eventKey !== searchEventKey(listing.id) || !isPublicListing(listing)) return false;
    if (auctionGroup(listing) !== "upcoming" && !isOpen(listing, now)) return false;
    const text = searchableText(listing);
    return savedSearches?.some(search => matchesSearch(text, listing.reservePrice === null, search)) ?? false;
  },
  email(listing, delivery) {
    const vehicle = listingTitle(listing);
    return buildNotificationEmail({
      ...delivery, vehicle, preference: "saved search", reason: "you saved a matching search",
      title: "New saved search match",
      message: `The ${vehicle} matches your saved search. View the listing to check the auction time and add it to your watchlist.`,
      href: `/listing/${listing.id}`, actionLabel: "View Listing",
    });
  },
} as const satisfies NotificationEmailPolicy;

const emailedNotifications = {
  search: searchEmail,
  outbid: outbidEmail,
  endingSoon: endingSoonEmail,
  start: startEmail,
  review: reviewEmail,
  result: resultEmail,
  completion: completionEmail,
};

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
  savedSearches?: SavedSearch[];
  userId: string;
  eventKey: string;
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
  if (!recipient?.email || recipient[policy.preference] !== true)
    return { send: false, reason: "email_disabled_or_missing" };
  if (savedEmail && savedEmail.to[0] !== recipient.email) return { send: false, reason: "recipient_changed" };
  const attempt = { savedSearches: notification.savedSearches, userId: notification.userId, eventKey: notification.eventKey, read: notification.read, retry: savedEmail !== null };
  if (!listing || !policy.isRelevant(listing, attempt, now)) return { send: false, reason: "alert_no_longer_relevant" };
  return {
    send: true,
    namespace: policy.namespace,
    email: savedEmail ?? policy.email(listing, { ...delivery, to: recipient.email }, attempt),
  };
}
