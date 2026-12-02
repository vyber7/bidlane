import { queueEndingSoonReminders } from "@/server/auction/ending-soon-reminders";
import { route } from "@/app/api/route-adapter";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = route({
  signIn: "scheduled-job",
  run: async () => ({ ok: true as const, summary: await queueEndingSoonReminders() }),
  refusals: {},
  respond: ({ summary }) =>
    Response.json(
      summary.failed ? { ...summary, error: "Some reminders could not be queued" } : summary,
      { status: summary.failed ? 500 : 200 },
    ),
  failure: { event: "auction.reminder_batch_failed", message: "Unable to queue auction reminders" },
});
