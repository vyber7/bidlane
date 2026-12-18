import { getNativeRepositories } from "@/server/platform/native-repositories";
import RestrictionNotice from "@/app/components/RestrictionNotice";
import type { Metadata } from "next";
import Link from "next/link";
import EmailVerification from "@/app/account/components/EmailVerification";
import ProfileEditor from "@/app/account/components/ProfileEditor";
import { getAccountUser } from "@/server/queries/current-user";

const Profile = async () => {
  const currentUser = await getAccountUser();
  if (!currentUser) return null;

  const restrictions = await getNativeRepositories().sanctions.current(currentUser.id);
  return (
    <div className="space-y-5">
      <section id="restrictions" className="scroll-mt-24">
        <h2 className="font-bold">Account Restrictions</h2>
        {restrictions.length ? restrictions.map(item => <RestrictionNotice key={item.id} restriction={item} />) : <p className="text-sm">No active restrictions.</p>}
      </section>
      <EmailVerification verified={Boolean(currentUser.emailVerified)} />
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
