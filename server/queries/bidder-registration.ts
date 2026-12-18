import { registeredBidder } from "@/domain/auction/bidder-registration";
import { registrationProgress } from "@/server/auth/bidder-registration";
import { getNativeRepositories } from "@/server/platform/native-repositories";

export async function bidderProgress(userId: string) {
  return registrationProgress(await getNativeRepositories().bidderRegistrations.find(userId));
}

export async function hasRegistration(userId: string) {
  return registeredBidder(await getNativeRepositories().bidderRegistrations.find(userId));
}
