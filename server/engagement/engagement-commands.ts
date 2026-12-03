import { getNativeRepositories } from "@/server/platform/native-repositories";
import type { NativeRepositories } from "@/prisma/native/repositories";
import { isDuplicateKey } from "@/prisma/native/transaction-errors";
import { runCommandTransaction, type Busy } from "@/server/platform/command-transaction";
import { type AbuseLimitRejection, checkAbuseLimit } from "@/server/quotas/abuse-limits";
import { type AssetRejection, checkOwnedAssets } from "@/server/uploads/uploaded-assets";
import { canViewListing } from "@/domain/listing/listing-capabilities";
import { isPublicListing } from "@/domain/listing/listing-review-rules";
import { commentNotifications } from "@/domain/notifications/notifications";
import { saveNotifications } from "@/server/notifications/notifications";
import { logger } from "@/server/platform/logger";
import { listingChannel, userChannel } from "@/server/realtime/catalog";
import { notificationsChanged, publish } from "@/server/realtime/server";
import { serializeListing } from "@/domain/utils/listing-serialization";
import type { CommentEvent } from "@/domain/types/auction-events";

// Engagement commands follow the auction commands' shape: each one owns its
// transaction and the real-time updates it sends after commit, and returns a
// typed outcome. Routes only parse requests and map rejections to HTTP.
//
// Every command reports transaction contention as the "busy" rejection. The
// abuse quota's and uploaded-image ownership refusals are reported as the
// command's own.

// ---------------------------------------------------------------------------
// Post a comment

export interface CommentRequest {
  author: { id: string };
  listingId: string;
  body: string;
  /** An uploaded image, which must belong to the author for this Listing. */
  image?: string;
  /** The client's Idempotency-Key, scoped to the author. */
  key: string;
}

export type CommentRejection =
  /** The author already posted a different comment under this key. */
  | "key-reused"
  | "not-found"
  /** The Listing isn't public, or left public view before the comment committed. */
  | "not-public"
  | AssetRejection
  | "busy";

export type CommentOutcome =
  /** `replayed` when the key names a comment that already committed, which is returned as stored. */
  | { ok: true; replayed: boolean; comment: CommentEvent }
  | { ok: false; reason: CommentRejection }
  | ({ ok: false } & AbuseLimitRejection);

type StoredComment = { createdAt: Date } & Omit<CommentEvent, "createdAt">;

type CommentAttempt =
  | { ok: true; replayed: true; comment: StoredComment }
  | { ok: true; replayed: false; comment: StoredComment; notificationUsers: string[] }
  | { ok: false; reason: CommentRejection }
  | ({ ok: false } & AbuseLimitRejection);

const MAX_COMMENT_ATTEMPTS = 3;

export async function postComment(request: CommentRequest, now: () => Date = () => new Date()): Promise<CommentOutcome> {
  // Keep quota writes outside the comment transaction so refused comments
  // count, and charge this request once however often its transaction retries.
  // Replays are found before the charge, so they are never charged.
  let admission: Promise<AbuseLimitRejection | null> | undefined;
  const admit = () => admission ??= checkAbuseLimit("comment", request.author.id).then((quota) => quota.ok ? null : quota);

  // A same-key race loses on the unique (author, key) index and needs a new
  // transaction to read the winner. Never retry an unknown commit.
  for (let attempt = 1; ; attempt++) {
    let outcome: CommentAttempt | Busy;
    try {
      outcome = await runCommandTransaction((tx) => attemptComment(tx, request, admit, now), {
        // Replays never notify or publish again.
        afterCommit: (posted) => posted.replayed ? undefined : publish("comment.realtime_update_failed", [
          { channel: listingChannel(request.listingId), event: "new-comment", payload: serializeComment(posted.comment) },
          ...notificationsChanged(posted.notificationUsers),
        ], { listingId: request.listingId }),
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      if (attempt === MAX_COMMENT_ATTEMPTS) return { ok: false, reason: "busy" };
      continue;
    }
    if (!outcome.ok) return outcome;
    return { ok: true, replayed: outcome.replayed, comment: serializeComment(outcome.comment) };
  }
}

async function attemptComment(
  tx: NativeRepositories,
  { author, listingId, body, image, key }: CommentRequest,
  admit: () => Promise<AbuseLimitRejection | null>,
  now: () => Date,
): Promise<CommentAttempt> {
  const previous = await tx.comments.findByKey(author.id, key);
  if (previous) {
    if (previous.listingId !== listingId || previous.body !== body || previous.image !== (image ?? null)) {
      return { ok: false, reason: "key-reused" };
    }
    // A committed comment is confirmed as stored, even if the Listing has
    // since left public view.
    return { ok: true, replayed: true, comment: previous };
  }

  const refused = await admit();
  if (refused) return { ok: false, ...refused };

  const listing = await tx.engagement.find(listingId);
  if (!listing) return { ok: false, reason: "not-found" };
  if (!isPublicListing(listing)) return { ok: false, reason: "not-public" };
  if (image) {
    const assets = await checkOwnedAssets({ userId: author.id, kind: "PHOTO", urls: [image], listingId });
    if (!assets.ok) return assets;
  }

  const createdAt = now();
  // Touch first: it only matches a public Listing, so approval changing
  // while this transaction runs rejects the comment before it is written.
  const touched = await tx.engagement.touchComment(listingId, createdAt);
  if (touched.count !== 1) return { ok: false, reason: "not-public" };
  const comment = await tx.comments.create({ listingId, userId: author.id, body, image, key }, createdAt);
  const notificationUsers = await saveNotifications(tx, commentNotifications(listing, comment, author.id));
  return { ok: true, replayed: false, comment, notificationUsers };
}

const serializeComment = (comment: StoredComment): CommentEvent => ({ ...comment, createdAt: comment.createdAt.toISOString() });

// ---------------------------------------------------------------------------
// Watch or unwatch a Listing

export interface WatchRequest {
  watcher: { id: string };
  listingId: string;
  watching: boolean;
}

/** A Listing that isn't public is reported as not found, so its existence stays hidden. */
export type WatchRejection = "not-found" | "busy";

export type WatchOutcome =
  | { ok: true; watching: boolean }
  | { ok: false; reason: WatchRejection };

export async function setWatch(request: WatchRequest): Promise<WatchOutcome> {
  const { watcher, listingId, watching } = request;
  return runCommandTransaction(async (tx) => {
    const listing = await tx.engagement.find(listingId);
    if (!listing || !isPublicListing(listing)) return { ok: false, reason: "not-found" } as const;
    const updated = await tx.engagement.setWatch(listingId, watcher.id, watching);
    if (updated.count !== 1) return { ok: false, reason: "not-found" } as const;
    return { ok: true, watching } as const;
  }, { afterCommit: () => publishWatch(request) });
}

async function publishWatch({ watcher, listingId, watching }: WatchRequest) {
  const context = { listingId, userId: watcher.id };
  // Read after commit so the watcher count and the viewer's state reflect
  // persisted data. The change is already recorded: a failed read must not
  // make the client roll it back.
  const snapshot = await getNativeRepositories().engagement.watchSnapshot(listingId, watcher.id).catch(() => {
    logger.warn("watchlist.realtime_update_failed", context);
    return null;
  });
  // Never send real-time updates for a Listing removed from public view.
  if (!snapshot || !isPublicListing({ status: snapshot.listing.status, reviewStatus: snapshot.reviewStatus })) return;

  await publish("watchlist.realtime_update_failed", [
    { channel: userChannel(watcher.id), event: "watching-update", payload: { listing: serializeListing(snapshot.listing), watching } },
    { channel: listingChannel(listingId), event: "watcher-count-update", payload: { listingId, watcherCount: snapshot.listing.watcherCount } },
  ], context);
}

// ---------------------------------------------------------------------------
// Record a Listing view

export interface ViewRequest {
  /** The signed-in viewer, or null for an anonymous visitor, whose views aren't counted. */
  viewer: { id: string; role?: string | null } | null;
  listingId: string;
}

/** A Listing the viewer can't see is reported as not found, so its existence stays hidden. */
export type ViewRejection = "not-found" | "busy";

export type ViewOutcome =
  | { ok: true; views: number }
  | { ok: false; reason: ViewRejection };

export async function recordView(request: ViewRequest, now: () => Date = () => new Date()): Promise<ViewOutcome> {
  const { viewer, listingId } = request;
  if (!viewer) {
    const listing = await getNativeRepositories().engagement.find(listingId);
    if (!listing || !canViewListing(listing, null)) return { ok: false, reason: "not-found" };
    return { ok: true, views: listing.views };
  }

  return runCommandTransaction(async (tx) => {
    const listing = await tx.engagement.find(listingId);
    if (!listing || !canViewListing(listing, viewer)) return { ok: false, reason: "not-found" } as const;

    // Each viewer counts once; a repeated visit returns the current count.
    const seenAt = now();
    const counted = await tx.engagement.claimView(listingId, viewer.id, seenAt);
    if (counted === null) return { ok: true, views: listing.views } as const;
    await tx.engagement.recordSeen(viewer.id, listingId, seenAt);
    return { ok: true, views: counted } as const;
  });
}
