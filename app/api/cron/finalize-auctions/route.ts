import { finalizeExpiredAuctions } from "@/server/auction/auction-finalization";
import { route } from "@/app/api/route-adapter";

export const dynamic = "force-dynamic";

export const GET = route({
  signIn: "scheduled-job",
  run: async () => ({ ok: true as const, summary: await finalizeExpiredAuctions() }),
  refusals: {},
  respond: ({ summary }) =>
    Response.json(
      summary.failed > 0 ? { ...summary, error: "Some auctions could not be finalized" } : summary,
      { status: summary.failed > 0 ? 500 : 200 },
    ),
  failure: { event: "auction.finalization_batch_failed", message: "Error finalizing auctions" },
});
