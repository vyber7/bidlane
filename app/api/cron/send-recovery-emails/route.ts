import { sendRecoveryEmails } from "@/server/notifications/recovery-email-delivery";
import { getEmailConfiguration } from "@/server/email/email";
import { route } from "@/app/api/route-adapter";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = route({
  signIn: "scheduled-job",
  run: async () => {
    if (!getEmailConfiguration() || !process.env.NEXTAUTH_SECRET) return { ok: false as const, reason: "unconfigured" as const };
    return { ok: true as const, summary: await sendRecoveryEmails() };
  },
  refusals: { unconfigured: [503, "Recovery email delivery is not configured"] },
  respond: ({ summary }) => Response.json(summary, { status: summary.failed ? 500 : 200 }),
  // Errors can carry recovery tokens or recipients.
  failure: { event: "recovery.email_batch_failed", message: "Unable to process recovery emails", private: true },
});
