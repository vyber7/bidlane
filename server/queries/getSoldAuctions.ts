import { getReadRepositories } from "@/server/platform/read-repositories";
import { logger } from "@/server/platform/logger";
import { auctionSidebarLimit } from "@/domain/auction/auction-inventory";
import { toPublicListing } from "@/domain/listing/listing-codec";

async function getSoldAuctions() {
  try {
    const soldAuctions = await getReadRepositories().listings.sold(auctionSidebarLimit);
    return soldAuctions.map((listing) => toPublicListing(listing));
  } catch (error) {
    logger.error("auctions.sold_fetch_failed", error);
    return [];
  }
}
export default getSoldAuctions;
