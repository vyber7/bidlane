import { marketplaceRegistrationProgress } from "@/server/queries/marketplace-registration";
import AccountRegistration from "@/app/account/components/AccountRegistration";
import DraftReturn from "@/app/account/components/DraftReturn";
import { currentRestrictions } from "@/server/queries/sanctions";
import RestrictionNotice from "@/app/components/RestrictionNotice";
import type { Metadata } from "next";
import Link from "next/link";
import EmailVerification from "@/app/account/components/EmailVerification";
import ProfileEditor from "@/app/account/components/ProfileEditor";
import { getAccountUser } from "@/server/queries/current-user";
import { isListingId } from "@/domain/schemas/common";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { parseDraftQuery } from "@/domain/listing/draft-location";

const Profile = async ({ searchParams }: { searchParams: Promise<{
  listing?: string | string[];
  draft?: string | string[];
  mediaSkipped?: string | string[];
}> }) => {
  const currentUser = await getAccountUser();
  if (!currentUser) return null;

  const [restrictions, registration, drafts, { listing, draft, mediaSkipped }] = await Promise.all([
    currentRestrictions(currentUser.id), marketplaceRegistrationProgress(currentUser.id), getNativeRepositories().drafts.list(currentUser.id), searchParams,
  ]);
  const listingId = isListingId(listing) ? listing : undefined;
  return (
    <div className="space-y-5">
      <section id="restrictions" className="scroll-mt-24">
        <h2 className="font-bold">Account Restrictions</h2>
        {restrictions.length ? restrictions.map(item => <RestrictionNotice key={item.id} restriction={item} />) : <p className="text-sm">No active restrictions.</p>}
      </section>
      <EmailVerification verified={Boolean(currentUser.emailVerified)} />
      <AccountRegistration userId={currentUser.id} key={currentUser.id} initial={registration} emailVerified={!!currentUser.emailVerified} listingId={listingId} />
      <DraftReturn userId={currentUser.id} origin={parseDraftQuery({ draft, mediaSkipped })} openDrafts={drafts.map(({ id }) => id)} />
      <Link
        href={`/sellers/${currentUser.id}`}
        className="inline-block rounded-sm text-sm font-bold underline underline-offset-2 hover:text-slate-700 hover:decoration-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
      >
        View Your Public Seller Profile
      </Link>
      <ProfileEditor
        user={{
          name: currentUser.name ?? "",
          email: currentUser.email ?? "",
          image: currentUser.image ?? "",
          createdAt: currentUser.createdAt.toISOString(),
          hasPassword: currentUser.hasPassword,
        }}
      />
    </div>
  );
};

export const metadata: Metadata = { title: "Profile" };

export default Profile;
