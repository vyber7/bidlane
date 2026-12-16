import type { NotificationDraft } from "@/domain/notifications/notifications";
import type { NativeRepositories } from "@/prisma/native/repositories";
import { runCommandTransaction } from "@/server/platform/command-transaction";
import { logger } from "@/server/platform/logger";
import { publishNotificationChanges, saveNotifications } from "./notifications";

export async function queueReminderBatch({
  batchSize, candidates, claim, failureEvent,
}: {
  batchSize: number;
  candidates(limit: number): Promise<{ id: string }[]>;
  claim(tx: NativeRepositories, id: string): Promise<NotificationDraft[] | null>;
  failureEvent: string;
}) {
  const startedAt = Date.now();
  const limit = Math.min(Math.max(Math.trunc(batchSize), 1), 100);
  const listings = await candidates(limit);
  const summary = { checked: 0, queued: 0, skipped: 0, failed: 0, hasMore: listings.length === limit };
  for (const { id } of listings) {
    if (Date.now() - startedAt >= 40000) {
      summary.hasMore = true;
      break;
    }
    summary.checked += 1;
    try {
      const queued = await runCommandTransaction(async (tx) => {
        // Claim and persist together so a crash cannot lose or duplicate reminders.
        const drafts = await claim(tx, id);
        if (!drafts) return { ok: false, reason: "not-due" } as const;
        return { ok: true, users: await saveNotifications(tx, drafts) } as const;
      }, {
        onContention: () => { throw new Error("Reminder met transaction contention"); },
        afterCommit: ({ users }) => publishNotificationChanges(users),
      });
      if (queued.ok) summary.queued += 1;
      else summary.skipped += 1;
    } catch (error) {
      summary.failed += 1;
      logger.error(failureEvent, error, { listingId: id });
    }
  }
  return summary;
}
