// The Review module: Review decisions and the review queue.

import type { z } from "@/domain/schemas/zod";
import type { ReviewStatus } from "@/prisma/native/listing-authoring";
import { runCommandTransaction } from "@/server/platform/command-transaction";
import type { listingDecisionSchema } from "@/domain/schemas/listing-review";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { checkAdmin } from "@/server/auth/admin";
import { auctionPhase } from "@/domain/auction/auction-lifecycle";
import { listingCapabilities } from "@/domain/listing/listing-capabilities";
import { publishScheduleChange } from "@/server/auction/auction-opening";
import { reviewNotifications, scheduleNotification } from "@/domain/notifications/notifications";
import { publishNotificationChanges, saveNotifications, saveSearchMatches } from "@/server/notifications/notifications";

// The visibility rule, Approval requirement and Review labels live in
// domain/listing/listing-review-rules, and who may see a Listing before
// Approval in domain/listing/listing-capabilities (canViewListing). Neither has
// server dependencies, so client code can use them too. The same rule as a
// database filter lives in the data layer (prisma/listing-visibility).

const reviewQueuePageSize = 20;

// Pages rely on these reads to authorize themselves.
export async function getReviewQueue(page = 1, filter: ReviewStatus = "PENDING") {
  const access = await checkAdmin();
  if (!access.ok) return access;
  const listings = await getNativeRepositories().listingAuthoring.reviewQueue(page, filter);
  return { ok: true, listings: listings.slice(0, reviewQueuePageSize), hasMore: listings.length > reviewQueuePageSize } as const;
}

export async function getListingReview(id: string) {
  const access = await checkAdmin();
  if (!access.ok) return access;
  const listing = await getNativeRepositories().listingAuthoring.reviewDetail(id);
  if (!listing) return { ok: false, reason: "not-found" } as const;
  const now = Date.now();
  return { ok: true, listing: { ...listing, phase: auctionPhase(listing, now).phase, canReview: listingCapabilities(listing, access.user, now).review.allowed } } as const;
}

type Reviewer = { id: string; name: string | null; role?: string | null };
export type ReviewRefusal = { ok: false; reason: "not-found" | "not-admin" | "own-listing" | "not-upcoming" | "stale" };
export type ReviewOutcome = { ok: true; reviewStatus: ReviewStatus; reviewRevision: number } | ReviewRefusal;

const refuse = (reason: ReviewRefusal["reason"]): ReviewRefusal => ({ ok: false, reason });

// Transaction contention means another change reached the Listing first, so
// the administrator gets the same reload refusal as for a stale revision.
export async function reviewListing(reviewer: Reviewer, id: string, input: z.output<typeof listingDecisionSchema>): Promise<ReviewOutcome> {
  const reviewRevision = input.revision + 1;
  const result = await runCommandTransaction(async (tx) => {
    const now = new Date();
    const listing = await tx.listingAuthoring.find(id);
    if (!listing) return refuse("not-found");
    const { review } = listingCapabilities(listing, reviewer, now.getTime());
    if (!review.allowed) return refuse(review.reason);
    if (listing.reviewRevision !== input.revision) return refuse("stale");
    const cancelled = input.decision === "CHANGES_REQUESTED" && listing.scheduleId;
    const updated = await tx.listingAuthoring.setReview(id, input, now, Boolean(cancelled));
    if (updated.count !== 1) return refuse("stale");
    await tx.listingAuthoring.addReview(id, input, { id: reviewer.id, name: reviewer.name }, now);
    const notices = reviewNotifications(listing, input.decision, reviewRevision, now);
    if (cancelled) notices.push(scheduleNotification(listing, cancelled, "cancelled", now));
    const users = await saveNotifications(tx, notices);
    if (input.decision === "APPROVED" && listing.reviewStatus !== "APPROVED") {
      const buyers = await saveSearchMatches(tx, listing, now);
      return { ok: true, users: users.concat(buyers), cancelled } as const;
    }
    return { ok: true, users, cancelled } as const;
  }, {
    onContention: () => refuse("stale"),
    afterCommit: ({ users, cancelled }) => cancelled ? publishScheduleChange(id, users) : publishNotificationChanges(users),
  });
  return result.ok ? { ok: true, reviewStatus: input.decision, reviewRevision } : result;
}
