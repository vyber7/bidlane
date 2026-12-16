import type { Metadata } from "next";
import { getReadRepositories } from "@/server/platform/read-repositories";
import { getAccountUser } from "@/server/queries/current-user";
import SellerAnalytics from "../components/SellerAnalytics";

export const metadata: Metadata = { title: "Seller Analytics" };

export default async function AnalyticsPage() {
  const seller = await getAccountUser();
  if (!seller) return null;
  const listings = await getReadRepositories().sellers.analytics(seller.id);
  return <SellerAnalytics listings={listings} />;
}
