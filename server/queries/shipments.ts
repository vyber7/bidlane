import { buildShipments } from "@/domain/account/shipments";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { getReadRepositories } from "@/server/platform/read-repositories";

export async function getShipments(userId: string) {
  const listings = await getReadRepositories().shipments.forUser(userId);
  const shipments = buildShipments(listings, userId);
  const ids = shipments.filter(row => row.completion).map(row => row.id);
  const reports = await getNativeRepositories().problemReports.forReporter(userId, ids);
  const byListing = Map.groupBy(reports, report => report.listingId);
  return shipments.map(row => ({ ...row, reports: byListing.get(row.id) ?? [] }));
}
