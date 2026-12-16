import { route } from "@/app/api/route-adapter";
import { listingIdSchema } from "@/domain/schemas/common";
import { problemReportSchema } from "@/domain/schemas/problem-report";
import { z } from "@/domain/schemas/zod";
import { submitProblemReport } from "@/server/listing/problem-reports";

export const POST = route({
  signIn: "user",
  params: z.object({ id: listingIdSchema }),
  body: { schema: problemReportSchema },
  run: ({ user, params, body }) => submitProblemReport(params.id, user.id, body),
  refusals: {
    "not-found": [404, "Sold transaction not found."],
    "invalid-category": [400, "Choose a category that applies to your side of the sale."],
    conflict: [409, "Your reports have changed. Reload the page to see the latest report."],
  },
  respond: ({ report }) => Response.json({ report }, { headers: { "Cache-Control": "private, no-store" } }),
  failure: { private: true, event: "transaction.report_failed", message: "Unable to submit your report. Please try again." },
});
