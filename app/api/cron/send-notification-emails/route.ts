import { sendNotificationEmails } from "@/server/notifications/notification-email-delivery";
import { getEmailConfiguration } from "@/server/email/email";
import { route } from "@/app/api/route-adapter";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = route({
  signIn: "scheduled-job",
  run: async () => {
    if (!getEmailConfiguration()) return { ok: false as const, reason: "unconfigured" as const };
    return { ok: true as const, summary: await sendNotificationEmails() };
  },
  refusals: { unconfigured: [503, "Email delivery is not configured"] },
  respond: ({ summary }) =>
    Response.json(
      summary.failed ? { ...summary, error: "Some notification emails could not be processed" } : summary,
      { status: summary.failed ? 500 : 200 },
    ),
  // Provider errors can name recipients.
  failure: { event: "notification.email_batch_failed", message: "Unable to process notification emails", private: true },
});
