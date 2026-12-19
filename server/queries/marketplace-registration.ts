import { registeredAs } from "@/domain/account/marketplace-registration";
import { registrationProgress } from "@/server/auth/marketplace-registration";
import { getNativeRepositories } from "@/server/platform/native-repositories";

export async function marketplaceRegistrationProgress(userId: string) {
  return registrationProgress(await getNativeRepositories().marketplaceRegistrations.find(userId));
}

export async function isRegisteredBidder(userId: string) {
  return registeredAs(await getNativeRepositories().marketplaceRegistrations.find(userId), "bidder");
}
