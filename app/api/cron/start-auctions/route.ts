import { openScheduledAuctions } from "@/server/auction/auction-schedule";
import { route } from "@/app/api/route-adapter";

export const dynamic = "force-dynamic";

export const GET = route({
  signIn: "scheduled-job",
  run: async () => ({ ok: true as const, summary: await openScheduledAuctions() }),
  refusals: {},
  respond: ({ summary }) => Response.json(summary, { status: summary.failed ? 500 : 200 }),
  failure: { event: "auction.start_batch_failed", message: "Error opening scheduled auctions" },
});
