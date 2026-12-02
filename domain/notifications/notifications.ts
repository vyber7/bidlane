import type { Listing } from "@/domain/types/database";
import type { AccountNotification } from "@/domain/types/account";
import { soldAuction, transactionHref } from "@/domain/listing/transaction-completion";
import { transactionAccess } from "@/domain/listing/listing-capabilities";
import type { ListingField } from "@/domain/listing/listing-codec";
import { auctionPhase } from "@/domain/auction/auction-lifecycle";
import { buildOutbidEmail, type OutbidEmailPayload } from "@/domain/notifications/outbid-email";

type Vehicle = Pick<Listing, "id" | "year" | "make" | "model" | "userId">;
export type NotificationDraft = Omit<
  AccountNotification,
  "id" | "createdAt" | "readAt"
> & {
  userId: string;
  eventKey: string;
  createdAt: Date;
  emailListingId?: string;
};
const vehicleName = (listing: Pick<Listing, "year" | "make" | "model">) =>
  `${listing.year} ${listing.make} ${listing.model}`;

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
      kind: "bid",
      title: "You’ve been outbid",
      message: `Another bidder has taken the lead on the ${vehicleName(listing)}. There’s still time to bid again.`,
      href: `/listing/${listing.id}#bids`,
      actionLabel: "Bid again",
      tone: "warning",
      createdAt: bid.createdAt,
      emailListingId: listing.id,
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
        ? `The ${vehicleName(listing)} has sold. Contact the buyer to arrange the next steps.`
        : sold ? `The ${vehicleName(listing)} has sold.`
        : `The auction for your ${vehicleName(listing)} closed without a sale.`,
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
        ? `Your bid won the ${vehicleName(listing)}. Contact the seller to arrange the next steps.`
        : `The auction for the ${vehicleName(listing)} has ended${sold ? "." : " without a sale."}`,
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
      message: `Bidding is open on the ${vehicleName(listing)}.`,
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
      kind: "auction",
      title: "Auction ending soon",
      message: `The ${vehicleName(listing)} is in its final hour. Check the latest bid and time remaining.`,
      createdAt,
      href: `/listing/${listing.id}#bids`,
      actionLabel: "View auction",
      tone: "warning",
      emailListingId: listing.id,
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
      message: `${comment.user?.name || "A buyer"} commented on your ${vehicleName(listing)}${comment.body ? `: “${comment.body.slice(0, 100)}${comment.body.length > 100 ? "…" : ""}”` : "."}`,
      createdAt: comment.createdAt,
      href: `/listing/${listing.id}#comments`,
      actionLabel: "View comment",
      tone: "neutral",
    },
  ];
}

// Email policies. A Notification is emailed when its builder sets
// `emailListingId`; delivery then looks up the policy its kind owns. To add
// an emailable kind, give its builder an `emailListingId` and add its policy
// to `emailPolicies`. Each kind may have one emailable builder.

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

export interface NotificationEmailPolicy {
  /** The user preference that allows this email. */
  preference: EmailPreference;
  /** Prefixes the provider idempotency key, so kinds never share keys. */
  namespace: string;
  /** Whether the email is still worth sending to this recipient now. */
  isRelevant(listing: EmailedListing, recipientId: string, now: Date): boolean;
  /** The email for this recipient. */
  email(
    listing: EmailedListing,
    delivery: { from: string; origin: string; to: string },
  ): OutbidEmailPayload;
}

const isOpen = (listing: EmailedListing, now: Date) =>
  auctionPhase(listing, now.getTime()).phase === "open";

const auctionEmail = (endingSoon: boolean): NotificationEmailPolicy["email"] =>
  (listing, delivery) =>
    buildOutbidEmail({ ...delivery, vehicle: vehicleName(listing), listingId: listing.id, endingSoon });

/** Goes with `outbidNotifications`. */
const outbidEmail: NotificationEmailPolicy = {
  preference: "outbidEmailsEnabled",
  namespace: "outbid",
  isRelevant: (listing, recipientId, now) =>
    isOpen(listing, now) && listing.highestBidderId !== recipientId,
  email: auctionEmail(false),
};

/** Goes with `endingSoonNotifications`, which alone decides the audience. */
const endingSoonEmail: NotificationEmailPolicy = {
  preference: "endingSoonEmailsEnabled",
  namespace: "ending-soon",
  isRelevant: (listing, _recipientId, now) => isOpen(listing, now),
  email: auctionEmail(true),
};

const emailPolicies: Partial<Record<NotificationDraft["kind"], NotificationEmailPolicy>> = {
  bid: outbidEmail,
  auction: endingSoonEmail,
};

/** The email policy a Notification kind owns, or null when it is never emailed. */
export function emailPolicy(kind: string): NotificationEmailPolicy | null {
  return Object.hasOwn(emailPolicies, kind) ? emailPolicies[kind as NotificationDraft["kind"]] ?? null : null;
}
