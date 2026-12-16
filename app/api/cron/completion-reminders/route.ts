import { queueCompletionReminders } from "@/server/listing/listing-completion";
import { route } from "@/app/api/route-adapter";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = route({
  signIn: "scheduled-job",
  run: async () => ({ ok: true as const, summary: await queueCompletionReminders() }),
  refusals: {},
  respond: ({ summary }) =>
    Response.json(
      summary.failed ? { ...summary, error: "Some reminders could not be queued" } : summary,
      { status: summary.failed ? 500 : 200 },
    ),
  failure: { event: "transaction.reminder_batch_failed", message: "Unable to queue completion reminders" },
});
