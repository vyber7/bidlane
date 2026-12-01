import type { Metadata } from "next";
import BidsAndWinsDashboard from "@/app/account/components/BidsAndWinsDashboard";
import { getAccountUser } from "@/server/queries/current-user";
import { getReadRepositories } from "@/server/platform/read-repositories";
import { buildBidSummaries } from "@/domain/account/bid-summaries";

const BidsAndWins = async () => {
  const currentUser = await getAccountUser();
  if (!currentUser) return null;

  const bids = await getReadRepositories().bids.forUser(currentUser.id);

  return (
    <BidsAndWinsDashboard bids={buildBidSummaries(bids, currentUser.id)} currentUserId={currentUser.id} />
  );
};

export const metadata: Metadata = { title: "Bids & Wins" };

export default BidsAndWins;
