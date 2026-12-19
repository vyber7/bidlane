import { currentRestrictions } from "@/server/queries/sanctions";
import { marketplaceRegistrationProgress } from "@/server/queries/marketplace-registration";
import RestrictionNotice from "@/app/components/RestrictionNotice";
import { getNativeRepositories } from "@/server/platform/native-repositories";
import { sellerRegistrationRequired, serializeDraft } from "@/server/listing/listing-submission";
import { listingIdSchema } from "@/domain/schemas/common";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import getCurrentUser from "@/server/queries/getCurrentUser";
import type { Metadata } from "next";
import SubmitForm from "./components/SubmitForm";
import AuctionSidebar from "@/app/components/AuctionSidebar";
import getSoldAuctions from "@/server/queries/getSoldAuctions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Submit Listing",
  robots: { index: false, follow: true },
  description: "Submit a vehicle for auction.",
};

async function SubmitVehicle({ searchParams }: { searchParams: Promise<{ draft?: string; mediaSkipped?: string }> }) {
  const [soldAuctions, currentUser] = await Promise.all([getSoldAuctions(), getCurrentUser()]);

  if (!currentUser) redirect("/signin");
  const [restrictions, progress] = await Promise.all([currentRestrictions(currentUser.id), marketplaceRegistrationProgress(currentUser.id)]);
  const restriction = restrictions.find(item => item.scope === "selling");
  const { draft: draftId, mediaSkipped } = await searchParams;
  let initialDraft;
  let relistedFromId;
  if (draftId !== undefined) {
    if (!listingIdSchema.safeParse(draftId).success) notFound();
    const draft = await getNativeRepositories().drafts.owned(draftId, currentUser.id);
    if (!draft) notFound();
    if (draft.publishedListingId) redirect(`/listing/${draft.publishedListingId}`);
    initialDraft = serializeDraft(draft);
    relistedFromId = draft.relistedFromId;
  }

  return (
    <div className="mx-auto grid min-h-lvh max-w-6xl gap-10 px-4 pb-10 pt-24 sm:px-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:px-8">
      <div className="w-full rounded-md lg:p-0">
        <h1 className="pb-2 text-3xl font-bold">{relistedFromId ? "Relist Your Vehicle" : "Submit Your Vehicle"}</h1>
        {relistedFromId ? (
          <div className="mb-6 space-y-2 text-sm text-slate-600">
            <p>Check the mileage, condition, photos and reserve before submitting for a new review. Your <Link className="font-semibold underline" href={`/listing/${relistedFromId}`}>original auction</Link> and its bids will stay unchanged.</p>
            {mediaSkipped === "1" && <p role="status" className="rounded-lg bg-amber-50 p-3 text-amber-900">Some photos or records couldn’t be verified. Upload any missing files again before submitting.</p>}
          </div>
        ) : (
          <p className="mb-6 text-sm text-slate-500">Add your details and photos, then preview your listing before submitting. Your draft saves as you work. Submitted listings need admin approval before they appear publicly or bidding can open.</p>
        )}
        {restriction && <RestrictionNotice restriction={restriction} />}
        <SubmitForm restricted={!!restriction} key={initialDraft?.id ?? "new"} initialDraft={initialDraft}
          mediaSkipped={!!relistedFromId && mediaSkipped === "1"}
          emailVerified={Boolean(currentUser.emailVerified)}
          registrationRequired={sellerRegistrationRequired()}
          contact={{ hasLegalName: !!progress.legalName.trim(), phoneVerified: progress.verified, sellerAccepted: progress.accepted.seller }} />
      </div>
      <AuctionSidebar variant="sold" auctions={soldAuctions} />
    </div>
  );
}

export default SubmitVehicle;
