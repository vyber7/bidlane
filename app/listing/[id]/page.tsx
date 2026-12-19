import { isRegisteredBidder } from "@/server/queries/marketplace-registration";
import { currentRestrictions } from "@/server/queries/sanctions";
import RestrictionNotice from "@/app/components/RestrictionNotice";
import LocalTime from "@/app/components/LocalTime";
import Description from "./components/Description";
import Comments from "./components/Comments";
import getCurrentUser from "@/server/queries/getCurrentUser";
import AuctionSidebar from "@/app/components/AuctionSidebar";
import AuctionBar from "./components/AuctionBar";
import AuctionStartForm from "./components/AuctionStartForm";
import Bids from "./components/Bids";
import Gallery from "./components/Gallery";
import CoverImage from "./components/CoverImage";
import { AuctionProvider } from "@/app/context/AuctionContext";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { FiArrowLeft, FiMapPin } from "react-icons/fi";
import VehicleRecords from "@/app/components/VehicleRecords";
import ListingEditor from "./components/ListingEditor";
import VehicleHistory from "@/app/components/VehicleHistory";
import { vehicleFacts } from "@/domain/listing/vehicle-facts";
import { formatAmount } from "@/domain/utils/format";
import {
  hiddenListingMetadata,
  listingMetadata,
} from "@/domain/listing/listing-metadata";
import { listingTitle } from "@/domain/listing/listing-display";
import {
  findListingSnapshot,
  getListingPageView,
} from "@/server/queries/listing-page-view";

export async function generateMetadata(props: Params): Promise<Metadata> {
  const { id } = await props.params;
  const listing = await findListingSnapshot(id);
  return listing ? listingMetadata(listing) : hiddenListingMetadata;
}

interface Params {
  params: Promise<{ id: string }>;
}

const Listing = async (props: Params) => {
  const { id } = await props.params;
  const view = await getListingPageView(id, await getCurrentUser());
  if (!view) notFound();
  const {
    listing,
    auction,
    viewer,
    sections,
    review,
    transaction,
    bids,
    comments,
    seller,
    related,
  } = view;
  const [restrictions, registered] = await Promise.all([
    viewer ? currentRestrictions(viewer.id) : [],
    viewer?.emailVerified && viewer.id !== listing.userId ? isRegisteredBidder(viewer.id) : false,
  ]);
  const selling = restrictions.find(item => item.scope === "selling");
  const bidding = restrictions.find(item => item.scope === "bidding");
  const title = listingTitle(listing);

  return (
    <AuctionProvider
      key={id}
      listing={auction}
      viewerId={viewer?.id}
      bids={bids}
      comments={comments}
    >
      <div className="mx-auto max-w-6xl px-4 pb-16 pt-24 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="mb-6 inline-flex items-center gap-2 text-sm font-semibold text-slate-500 transition hover:text-slate-950"
        >
          <FiArrowLeft aria-hidden="true" /> All Auctions
        </Link>
        <header className="mb-6">
          <h1 className="text-balance text-3xl font-black tracking-tight text-slate-950 sm:text-5xl">
            {title}
          </h1>
          <div className="mt-4 flex items-center justify-between gap-3 whitespace-nowrap text-xs text-slate-500 sm:justify-start sm:gap-0 sm:text-sm">
            <div className="flex min-w-0 items-center">
              <FiMapPin
                aria-hidden="true"
                className="mr-1 hidden shrink-0 min-[360px]:block sm:mr-1.5"
              />
              <span className="min-w-[4ch] truncate" title={listing.location}>
                {listing.location}
              </span>
            </div>
            <span className="shrink-0 sm:ml-5">
              {formatAmount(listing.miles)} miles
            </span>
            <div className="flex min-w-0 items-center sm:ml-5">
              <span className="mr-1 shrink-0">Listed by</span>
              <Link
                href={`/sellers/${listing.userId}?fromListing=${id}`}
                title={seller?.name || undefined}
                className="min-w-[4ch] truncate py-0.5 font-semibold text-slate-900 underline decoration-amber-400 underline-offset-4"
              >
                {seller?.name || "Seller"}
              </Link>
            </div>
          </div>
        </header>
        {listing.scheduleId && listing.auctionStartsAt && listing.auctionEndsAt && (
          <section aria-label="Auction schedule" className="mb-6 flex flex-wrap gap-x-10 gap-y-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-slate-900">
            <p><span className="mb-1 block font-semibold text-amber-900">Bidding opens</span><LocalTime date={listing.auctionStartsAt} /></p>
            <p><span className="mb-1 block font-semibold text-amber-900">Bidding ends</span><LocalTime date={listing.auctionEndsAt} /></p>
          </section>
        )}
        {transaction && (
          <section
            className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 p-5"
            aria-label="Vehicle handoff"
          >
            <h2 className="font-bold text-gray-950">
              {listing.handoffFailedAt ? "Handoff History" : "Finish the Handoff Together"}
            </h2>
            <p className="mt-2 text-sm text-gray-700">
              {listing.handoffFailedAt
                ? "Review earlier confirmations or report a problem in Purchases & Sales."
                : `Track payment, paperwork, and pickup with your ${transaction.role === "seller" ? "buyer" : "seller"}.`}
            </p>
            <Link
              href={transaction.href}
              className="mt-3 inline-block text-sm font-bold underline"
            >
              Open Completion Checklist <span aria-hidden="true">→</span>
            </Link>
          </section>
        )}
        {review && (
          <section
            id="listing-review"
            className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-5"
            aria-label="Listing review status"
          >
            <h2 className="font-bold">{review.label}</h2>
            <p className="mt-2 text-sm text-slate-700">{review.copy}</p>
            {review.note && (
              <p className="mt-3 whitespace-pre-wrap break-words text-sm font-semibold">
                {review.note}
              </p>
            )}
            {sections.editor && listing.reviewStatus === "CHANGES_REQUESTED" && (
              <a href="#listing-correction" className="mt-3 inline-block text-sm font-bold underline">
                Edit Listing <span aria-hidden="true">→</span>
              </a>
            )}
            {review.reviewHref && (
              <Link
                href={review.reviewHref}
                className="mt-3 inline-block text-sm font-bold underline"
              >
                Review This Listing <span aria-hidden="true">→</span>
              </Link>
            )}
          </section>
        )}
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 lg:col-start-1 lg:row-start-1">
            <CoverImage
              key={`${id}:${listing.reviewRevision}`}
              url={listing.coverImage || undefined}
              alt={title}
            />
          </div>
          <aside
            className="lg:col-start-2 lg:row-start-1"
            aria-label="Vehicle overview"
          >
            <section className="rounded-2xl border border-slate-200 bg-white p-6">
              <h2 className="mb-4 text-lg font-bold tracking-tight">
                Vehicle at a Glance
              </h2>
              <dl className="divide-y divide-slate-100 text-sm">
                {vehicleFacts(listing).map(({ label, value }) => (
                  <div key={label} className="flex justify-between gap-4 py-3">
                    <dt className="shrink-0 text-slate-500">{label}</dt>
                    <dd className="min-w-0 break-words text-right font-semibold text-slate-900">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          </aside>
          <div className="min-w-0 lg:col-start-1 lg:row-start-2">
            <div className="space-y-6">
              {sections.startForm && selling && <RestrictionNotice restriction={selling} />}
              {sections.startForm && !selling && <AuctionStartForm
                key={listing.scheduleId ?? "new"}
                listingId={id}
                schedule={listing.scheduleId ? {
                  scheduleId: listing.scheduleId, auctionStartsAt: listing.auctionStartsAt,
                  auctionEndsAt: listing.auctionEndsAt, startingBid: listing.startingBid, bidIncrement: listing.bidIncrement,
                } : undefined}
              />}
              {sections.editor && <ListingEditor listing={sections.editor} />}
              <Description description={listing.description} />
              <VehicleHistory details={listing} id="condition" />
              <Gallery
                key={`${id}:${listing.reviewRevision}`}
                vehicleName={title}
                initialImages={[...listing.images]}
              />
              <VehicleRecords records={listing.vehicleRecords} />
              <Bids
                restriction={bidding}
                relisting={view.relisting}
                sellerName={seller?.name}
                emailVerified={Boolean(viewer?.emailVerified)}
                registration={registered ? "complete" : process.env.BIDDER_REGISTRATION_MODE === "preview" ? "preview" : "required"}
              />
              {sections.comments && <Comments />}
            </div>
          </div>
          <AuctionSidebar variant="live" auctions={related} />
        </div>
        <div className="mt-6">
          <Link
            href="/faq"
            className="inline-block text-sm text-slate-500 hover:text-slate-950"
          >
            New to BidLane? Learn how bidding works{" "}
            <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>
      {sections.statusBar && <AuctionBar restricted={!!bidding} />}
    </AuctionProvider>
  );
};
export default Listing;
