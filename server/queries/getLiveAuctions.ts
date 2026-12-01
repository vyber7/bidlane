import { getReadRepositories } from "@/server/platform/read-repositories";
import { logger } from "@/server/platform/logger";
import { toPublicListing } from "@/domain/listing/listing-codec";

async function getLiveAuctions() {
  try {
    const liveAuctions = await getReadRepositories().listings.live();
    return liveAuctions.map((listing) => toPublicListing(listing));
  } catch (error) {
    logger.error("auctions.live_fetch_failed", error);
    return [];
  }
}
export default getLiveAuctions;
