// The Review module: Review decisions, the review queue and
// the rule for who can see a Listing before Approval.

import type { z } from "@/domain/schemas/zod";
import type { Listing } from "@/domain/types/database";
import type { ReviewStatus } from "@/prisma/native/listing-authoring";
import { authoringTransactionOptions, isTransactionContention } from "@/prisma/native/transaction-errors";
import type { listingDecisionSchema } from "@/domain/schemas/listing-review";
import { getNativeRepositories, withNativeTransaction } from "@/server/platform/native-repositories";
import getCurrentUser from "@/server/queries/getCurrentUser";
import { auctionPhase } from "@/domain/auction/auction-lifecycle";
import { isPublicListing } from "@/domain/listing/listing-review-rules";
import { listingCapabilities } from "@/domain/listing/listing-capabilities";

// The visibility rule, Approval requirement and Review labels live in
// domain/listing/listing-review-rules, which has no server dependencies so
// client code can use them too. The same rule as a database filter lives in
// the data layer (prisma/listing-visibility).

type ReviewableListing = Pick<Listing, "status" | "reviewStatus">;

export function canViewListing(listing: ReviewableListing & { userId: string }, user: { id: string; role?: string | null } | null) {
  return isPublicListing(listing) || Boolean(user && (listing.userId === user.id || user.role === "ADMIN"));
}

/** Why an administrator's read was refused. */
export type ReviewAccessRefusal = { ok: false; reason: "signed-out" | "not-admin" };

// Deliberately read the user on each request, so revoked access never
// survives in a session. Pages rely on these reads to authorize themselves.
async function administrator() {
  const user = await getCurrentUser();
  if (!user) return { ok: false, reason: "signed-out" } as const;
  if (user.role !== "ADMIN") return { ok: false, reason: "not-admin" } as const;
  return { ok: true, user } as const;
}

const reviewQueuePageSize = 20;

export async function getReviewQueue(page = 1, filter: ReviewStatus = "PENDING") {
  const access = await administrator();
  if (!access.ok) return access;
  const listings = await getNativeRepositories().listingAuthoring.reviewQueue(page, filter);
  return { ok: true, listings: listings.slice(0, reviewQueuePageSize), hasMore: listings.length > reviewQueuePageSize } as const;
}

export async function getListingReview(id: string) {
  const access = await administrator();
  if (!access.ok) return access;
  const listing = await getNativeRepositories().listingAuthoring.reviewDetail(id);
  if (!listing) return { ok: false, reason: "not-found" } as const;
  const now = Date.now();
  return { ok: true, listing: { ...listing, phase: auctionPhase(listing, now).phase, canReview: listingCapabilities(listing, access.user, now).review.allowed } } as const;
}

type Reviewer = { id: string; name: string | null; role?: string | null };
export type ReviewRefusal = { ok: false; reason: "not-found" | "not-admin" | "not-upcoming" | "stale" };
export type ReviewOutcome = { ok: true; reviewStatus: ReviewStatus; reviewRevision: number } | ReviewRefusal;

const refuse = (reason: ReviewRefusal["reason"]): ReviewRefusal => ({ ok: false, reason });

// Transaction contention means another change reached the Listing first, so
// the administrator gets the same reload refusal as for a stale revision.
export async function reviewListing(reviewer: Reviewer, id: string, input: z.output<typeof listingDecisionSchema>): Promise<ReviewOutcome> {
  try {
    return await recordDecision(reviewer, id, input);
  } catch (error) {
    if (isTransactionContention(error)) return refuse("stale");
    throw error;
  }
}

function recordDecision(reviewer: Reviewer, id: string, input: z.output<typeof listingDecisionSchema>) {
  return withNativeTransaction(async (tx): Promise<ReviewOutcome> => {
    const now = new Date();
    const listing = await tx.listingAuthoring.find(id);
    if (!listing) return refuse("not-found");
    const { review } = listingCapabilities(listing, reviewer, now.getTime());
    if (!review.allowed) return refuse(review.reason);
    if (listing.reviewRevision !== input.revision) return refuse("stale");
    const updated = await tx.listingAuthoring.setReview(id, input, now);
    if (updated.count !== 1) return refuse("stale");
    await tx.listingAuthoring.addReview(id, input, { id: reviewer.id, name: reviewer.name }, now);
    return { ok: true, reviewStatus: input.decision, reviewRevision: input.revision + 1 };
  }, authoringTransactionOptions);
}
