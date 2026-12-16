import ShipmentsDashboard from "@/app/account/components/ShipmentsDashboard";
import { getAccountUser } from "@/server/queries/current-user";
import { getShipments } from "@/server/queries/shipments";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Purchases & Sales",
  description: "Track payment, paperwork, and pickup with a shared checklist for buyers and sellers.",
};

const Shipments = async () => {
  const currentUser = await getAccountUser();
  if (!currentUser) return null;

  return <ShipmentsDashboard shipments={await getShipments(currentUser.id)} />;
};

export default Shipments;
