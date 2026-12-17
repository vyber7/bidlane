import { administratorRequired, route } from "@/app/api/route-adapter";
import { reportActionSchema } from "@/domain/schemas/problem-report";
import { updateProblemReport } from "@/server/listing/problem-reports";

export const PATCH = route({
  signIn: "admin",
  body: { schema: reportActionSchema },
  run: ({ user, body }) => updateProblemReport(user, body),
  refusals: {
    "not-admin": administratorRequired,
    busy: [503, "The report is busy. Please try again."],
    stale: [409, "This report has changed or is unavailable. Reload the queue before continuing."],
  },
  respond: () => Response.json({ ok: true }),
  failure: { private: true, event: "transaction.report_update_failed", message: "Unable to update the report. Please try again." },
});
