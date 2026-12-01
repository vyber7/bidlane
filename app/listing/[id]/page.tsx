import { getReadRepositories } from "@/server/platform/read-repositories";
import Description from "./components/Description";
import Comments from "./components/Comments";
import getComments from "@/server/queries/getComments";
import getCurrentUser from "@/server/queries/getCurrentUser";
import Aside from "@/app/submit-listing/components/Aside";
import getLiveAuctions from "@/server/queries/getLiveAuctions";
import getBids from "@/server/queries/getBids";
import AuctionStatusBar from "./components/AuctionStatusBar";
import MobileAuctionBar from "./components/MobileAuctionBar";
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
import { canViewListing } from "@/server/listing/listing-review";
import { isApproved, isPublicListing, reviewLabel } from "@/domain/listing/listing-review-rules";
import { toPublicListing, toSellerListing } from "@/domain/listing/listing-codec";
import VehicleHistory from "@/app/components/VehicleHistory";
import { vehicleSpecificationFields } from "@/domain/listing/vehicle-details";
import { transactionHref } from "@/domain/listing/transaction-completion";
import { listingCapabilities, type CapabilityListing, type Viewer } from "@/domain/listing/listing-capabilities";
import { formatAmount } from "@/domain/utils/format";
import { hiddenListingMetadata, listingMetadata, listingTitle } from "@/domain/listing/listing-metadata";
import { cache } from "react";

const isListingId = (id: string) => /^[a-f\d]{24}$/i.test(id);

/** One database read per request, shared by the page and its metadata. */
const findListing = cache((id: string) => getReadRepositories().listings.find(id));

export async function generateMetadata(props: Params): Promise<Metadata> {
  const { id } = await props.params;
  const listing = isListingId(id) ? await findListing(id) : null;
  return listing ? listingMetadata(listing) : hiddenListingMetadata;
}

/** What the viewer may do with the Listing at request time. */
function capabilitiesNow(listing: CapabilityListing, viewer: Viewer) {
  return listingCapabilities(listing, viewer, Date.now());
}

interface Params {
  params: Promise<{ id: string }>;
}

const Listing = async (props: Params) => {
  const { id } = await props.params;
  if (!isListingId(id)) notFound();
  const listing = await findListing(id);
  if (!listing) notFound();
  const currentUser = await getCurrentUser();
  if (!canViewListing(listing, currentUser)) notFound();

  const [comments, bids, seller, liveAuctions] = await Promise.all(
    [
      getComments(id),
      getBids(id),
      getReadRepositories().sellers.identity(listing.userId),
      getLiveAuctions(),
    ],
  );
  const title = listingTitle(listing);
  const can = capabilitiesNow(listing, currentUser);
  const transaction = can.completeTransaction;

  return (
    <AuctionProvider key={id} listing={toPublicListing(listing, currentUser?.id)} viewerId={currentUser?.id} bids={bids} comments={comments}>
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
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <FiMapPin aria-hidden="true" />
              {listing.location}
            </span>
            <span>{formatAmount(listing.miles)} miles</span>
            <span>
              Listed by{" "}
              <Link href={`/sellers/${listing.userId}?fromListing=${id}`} className="font-semibold text-slate-900 underline decoration-amber-400 underline-offset-4">
                {seller?.name || "Seller"}
              </Link>
            </span>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold">{seller?.emailVerified ? "Seller email verified" : "Seller email not verified"}</span>
          </div>
          <p className="mt-3 text-xs text-slate-500">Vehicle details and records are seller-reported. BidLane has not independently verified ownership, history, or condition. Email verification confirms inbox access, not identity or vehicle condition.</p>
        </header>
        {transaction?.canComplete && (
          <section className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 p-5" aria-label="Complete your transaction">
            <h2 className="font-bold text-gray-950">Finish the Handoff Together</h2>
            <p className="mt-2 text-sm text-gray-700">Track payment, paperwork, and pickup with your {transaction.role === "seller" ? "buyer" : "seller"}.</p>
            <Link href={transactionHref(id)} className="mt-3 inline-block text-sm font-bold underline">Open Completion Checklist <span aria-hidden="true">→</span></Link>
          </section>
        )}
        {can.seeReviewStatus && <section className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-5" aria-label="Listing review status">
          <h2 className="font-bold">{reviewLabel(listing)}</h2>
          <p className="mt-2 text-sm text-slate-700">{isApproved(listing) ? "Your listing is public and the seller can start the auction. Changes will require another review." : "This listing is visible only to its seller and admins. Admin approval is required before buyers can see it or bidding can open."}</p>
          {listing.reviewNote && <p className="mt-3 whitespace-pre-wrap break-words text-sm font-semibold">{listing.reviewNote}</p>}
          {currentUser?.role === "ADMIN" && <Link href={`/admin/listings/${id}`} className="mt-3 inline-block text-sm font-bold underline">Review This Listing <span aria-hidden="true">→</span></Link>}
        </section>}
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 lg:col-start-1 lg:row-start-1">
            <CoverImage
              key={`${id}:${listing.reviewRevision}`}
              listingId={id}
              url={listing.coverImage || undefined}
              alt={title}
            />
          </div>
          <aside
            className="space-y-5 lg:col-start-2 lg:row-start-1 lg:row-span-2"
            aria-label="Auction overview"
          >
            {isPublicListing(listing) && <AuctionStatusBar />}
            <section className="rounded-2xl border border-slate-200 bg-white p-6">
              <h2 className="mb-4 text-lg font-bold tracking-tight">
                Vehicle at a Glance
              </h2>
              <dl className="divide-y divide-slate-100 text-sm">
                {[
                  ["Year", listing.year],
                  ["Make", listing.make],
                  ["Model", listing.model],
                  [
                    "Mileage",
                    `${formatAmount(listing.miles)} miles`,
                  ],
                  ["Location", listing.location],
                  ["VIN / chassis", listing.vin?.trim() || "Not provided"],
                  ...vehicleSpecificationFields.map(
                    ({ id: field, label }) => [
                      label,
                      listing[field]?.trim() || "Not provided",
                    ],
                  ),
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="flex justify-between gap-4 py-3"
                  >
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
              {can.start.allowed && (
                <AuctionStartForm listingId={id} />
              )}
              {can.correct.allowed && <ListingEditor key={listing.reviewRevision} listing={toSellerListing(listing, currentUser)} />}
              <Description description={listing.description} />
              <VehicleHistory details={listing} id="condition" />
              <Gallery
                key={`${id}:${listing.reviewRevision}`}
                listingId={id}
                vehicleName={title}
                initialImages={[...listing.images]}
              />
              <VehicleRecords records={listing.vehicleRecords} />
              <Bids
                sellerName={seller?.name}
                emailVerified={Boolean(currentUser?.emailVerified)}
              />
              {isPublicListing(listing) && <Comments signedIn={Boolean(currentUser)} />}
            </div>
          </div>
        </div>
        <div className="mt-6 space-y-4">
          <Aside
            auctions={liveAuctions
              .filter((auction) => auction.id !== id)
              .slice(0, 4)}
            variant="live"
          />
          <Link
            href="/faq"
            className="inline-block px-2 text-sm text-slate-500 hover:text-slate-950"
          >
            New to BidLane? Learn how bidding works <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>
      <MobileAuctionBar />
    </AuctionProvider>
  );
};
export default Listing;
